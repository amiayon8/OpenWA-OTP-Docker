import 'dotenv/config';
import express from 'express';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isProductionMissingPassword,
  isAdminPasswordConfigured,
  verifyAdminPassword,
  signAdminToken,
  revokeAdminToken,
  extractAdminToken,
  setSessionCookie,
  clearSessionCookie,
  getAuthStatusForRequest,
  requireAdminAuth,
  checkLoginLockout,
  recordFailedLogin,
  clearFailedLogins,
  corsMiddleware,
  isIpAllowed,
  normalizeClientIp,
  securityHeadersMiddleware,
} from './auth.js';
import {
  DEFAULT_TEMPLATE,
  listApps,
  getAppById,
  getAppBySlug,
  findAppByApiKey,
  verifyAppApiKey,
  createApp,
  updateApp,
  createApiKeyForApp,
  revokeApiKeyForApp,
  rotateApiKey,
  deleteApp,
  recordAppStat,
  addLog,
  listLogs,
  getSummaryStats,
  getSettings,
  updateSettings,
} from './store.js';
import {
  resolveTarget,
  buildSmsText,
  parseMediaPayload,
  checkRecipientCooldown,
  startRecipientCooldown,
  getBulkLimit,
} from './sms.js';
import {
  initWhatsApp,
  getWhatsAppStatus,
  getSenderPoolSnapshot,
  addAndPairSender,
  pairExistingSender,
  toggleSenderPause,
  updateSenderLabel,
  removeSender,
  listGroups,
  listChats,
  listChatMessages,
  sendWhatsAppMessage,
} from './whatsapp.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, '');

if (isProductionMissingPassword()) {
  console.warn('[SECURITY WARNING] NODE_ENV=production but ADMIN_PASSWORD is not set.');
}

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(securityHeadersMiddleware);
app.use(corsMiddleware);
app.use(express.json({ limit: '25mb' }));
app.use(express.static(DIST_DIR));

function extractApiKey(req) {
  const direct = req.get('x-api-key');
  if (direct) return direct.trim();
  const auth = req.get('authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

function getBaseUrl(req) {
  if (PUBLIC_BASE_URL) return PUBLIC_BASE_URL;
  return `${req.protocol}://${req.get('host')}`;
}

// Optional IP allowlist check for public API endpoints
function enforceApiIpAllowlist(req, res, next) {
  const settings = getSettings();
  if (!settings.ipAllowlistEnabled || settings.ipAllowlist.length === 0) {
    return next();
  }
  const clientIp = normalizeClientIp(req.ip || req.socket?.remoteAddress);
  if (!isIpAllowed(clientIp, settings.ipAllowlist)) {
    addLog({
      appName: 'Firewall',
      event: 'ip_blocked',
      status: 'err',
      detail: `Blocked IP ${clientIp}`,
    });
    return res.status(403).json({
      ok: false,
      error: 'Forbidden: client IP is not in the gateway allowlist.',
    });
  }
  return next();
}

// Rate limiters
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'Too many login attempts. Please wait 15 minutes.' },
});

const sendLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'Too many message requests. Please try again later.' },
});

const bulkLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'Too many bulk requests. Please try again later.' },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'Too many pairing requests. Wait a moment and try again.' },
});

async function handleSendSmsForApp(targetApp, payload, res, { isAdminTest = false } = {}) {
  const rawTarget = payload?.to || payload?.groupId || payload?.chatId || payload?.phone;
  const resolved = resolveTarget(rawTarget, targetApp.defaultCountryCode);
  if (!resolved.ok) {
    return res.status(400).json({ ok: false, error: resolved.error });
  }

  const settings = getSettings();
  const cooldown = checkRecipientCooldown(resolved.target, settings.recipientCooldownSeconds);
  if (cooldown.limited) {
    return res.status(429).json({
      ok: false,
      error: `Please wait ${cooldown.retryAfter}s before sending another message to this recipient.`,
      retryAfter: cooldown.retryAfter,
    });
  }

  const parsedMedia = parseMediaPayload(payload);
  if (!parsedMedia.ok) {
    return res.status(400).json({ ok: false, error: parsedMedia.error });
  }

  const captionOrMessage = payload?.caption ?? payload?.message;
  let finalText = '';
  if (parsedMedia.media) {
    if (captionOrMessage || (payload?.variables && Object.keys(payload.variables).length > 0)) {
      const built = buildSmsText({
        targetApp,
        message: captionOrMessage,
        variables: payload?.variables,
        raw: payload?.raw === true,
        spintaxEnabled: settings.spintaxEnabled,
      });
      if (!built.ok) {
        return res.status(400).json({ ok: false, error: built.error });
      }
      finalText = built.text;
    }
  } else {
    const built = buildSmsText({
      targetApp,
      message: captionOrMessage,
      variables: payload?.variables,
      raw: payload?.raw === true,
      spintaxEnabled: settings.spintaxEnabled,
    });
    if (!built.ok) {
      return res.status(400).json({ ok: false, error: built.error });
    }
    finalText = built.text;
  }

  try {
    const result = await sendWhatsAppMessage({
      to: resolved.target,
      text: finalText,
      media: parsedMedia.media,
      senderId: payload?.senderId || null,
    });
    startRecipientCooldown(resolved.target, settings.recipientCooldownSeconds);
    recordAppStat(targetApp.id, 'sent');
    const eventName = parsedMedia.media
      ? 'media_sent'
      : resolved.isGroup
        ? 'group_sent'
        : 'sms_sent';
    addLog({
      appId: targetApp.id,
      appName: targetApp.name,
      senderLabel: result.senderLabel || '',
      event: eventName,
      status: 'ok',
      phone: resolved.isJid ? '' : resolved.target,
      detail: parsedMedia.media
        ? `${parsedMedia.media.type}${parsedMedia.media.fileName ? `: ${parsedMedia.media.fileName}` : ''}`
        : resolved.isGroup
          ? `Group (${finalText.length} chars)`
          : `${finalText.length} chars`,
    });

    return res.json({
      ok: true,
      app: targetApp.slug,
      to: resolved.display,
      isGroup: resolved.isGroup,
      mediaType: parsedMedia.media?.type || null,
      message: `Message sent to ${resolved.display} on WhatsApp.`,
      messageId: result.id,
      ...(isAdminTest && result.senderLabel ? { sender: result.senderLabel } : {}),
    });
  } catch (err) {
    const status = err?.status || 502;
    recordAppStat(targetApp.id, 'failed');
    addLog({
      appId: targetApp.id,
      appName: targetApp.name,
      event: 'send_failed',
      status: 'err',
      phone: resolved.isJid ? '' : resolved.target,
      detail: err?.message || 'Send error',
    });
    return res.status(status).json({
      ok: false,
      error: err?.message || 'Failed to send WhatsApp message.',
    });
  }
}

async function handleSendBulkSmsForApp(targetApp, payload, res) {
  const rawTargets = Array.isArray(payload?.targets)
    ? payload.targets
    : Array.isArray(payload?.phones)
      ? payload.phones
      : [];

  if (rawTargets.length === 0) {
    return res.status(400).json({
      ok: false,
      error: 'Provide a non-empty "phones" or "targets" array.',
    });
  }

  const limit = getBulkLimit();
  if (rawTargets.length > limit) {
    return res.status(400).json({
      ok: false,
      error: `Bulk requests are limited to ${limit} recipients at a time.`,
    });
  }

  const settings = getSettings();
  const uniqueTargets = [];
  const seen = new Set();
  for (const item of rawTargets) {
    const resolved = resolveTarget(item, targetApp.defaultCountryCode);
    if (resolved.ok && !seen.has(resolved.target)) {
      seen.add(resolved.target);
      uniqueTargets.push(resolved);
    }
  }

  if (uniqueTargets.length === 0) {
    return res.status(400).json({
      ok: false,
      error: 'No valid phone numbers or group JIDs found.',
    });
  }

  const parsedMedia = parseMediaPayload(payload);
  if (!parsedMedia.ok) {
    return res.status(400).json({ ok: false, error: parsedMedia.error });
  }

  const captionOrMessage = payload?.caption ?? payload?.message;
  let finalText = '';
  if (parsedMedia.media) {
    if (captionOrMessage || (payload?.variables && Object.keys(payload.variables).length > 0)) {
      const built = buildSmsText({
        targetApp,
        message: captionOrMessage,
        variables: payload?.variables,
        raw: payload?.raw === true,
        spintaxEnabled: settings.spintaxEnabled,
      });
      if (!built.ok) {
        return res.status(400).json({ ok: false, error: built.error });
      }
      finalText = built.text;
    }
  } else {
    const built = buildSmsText({
      targetApp,
      message: captionOrMessage,
      variables: payload?.variables,
      raw: payload?.raw === true,
      spintaxEnabled: settings.spintaxEnabled,
    });
    if (!built.ok) {
      return res.status(400).json({ ok: false, error: built.error });
    }
    finalText = built.text;
  }

  const results = [];
  let sentCount = 0;
  let failedCount = 0;

  for (const item of uniqueTargets) {
    const cooldown = checkRecipientCooldown(item.target, settings.recipientCooldownSeconds);
    if (cooldown.limited) {
      failedCount += 1;
      results.push({
        to: item.display,
        ok: false,
        error: `Cooldown active (${cooldown.retryAfter}s remaining)`,
      });
      continue;
    }

    try {
      const result = await sendWhatsAppMessage({
        to: item.target,
        text: finalText,
        media: parsedMedia.media,
        senderId: payload?.senderId || null,
      });
      startRecipientCooldown(item.target, settings.recipientCooldownSeconds);
      recordAppStat(targetApp.id, 'sent');
      sentCount += 1;
      results.push({
        to: item.display,
        ok: true,
        messageId: result.id,
      });
    } catch (err) {
      recordAppStat(targetApp.id, 'failed');
      failedCount += 1;
      results.push({
        to: item.display,
        ok: false,
        error: err?.message || 'Send error',
      });
    }
  }

  addLog({
    appId: targetApp.id,
    appName: targetApp.name,
    event: 'bulk_sent',
    status: failedCount === 0 ? 'ok' : sentCount > 0 ? 'warn' : 'err',
    detail: `Sent ${sentCount}/${uniqueTargets.length}`,
  });

  return res.status(sentCount > 0 ? 200 : 502).json({
    ok: sentCount > 0,
    app: targetApp.slug,
    total: uniqueTargets.length,
    sent: sentCount,
    failed: failedCount,
    results,
  });
}

function healthHandler(_req, res) {
  const wa = getWhatsAppStatus();
  res.json({
    ok: true,
    service: 'openwa-sms',
    provider: wa.provider,
    whatsappReady: wa.ready,
    activeSenders: wa.activeCount,
    totalSenders: wa.totalCount,
    status: wa.status,
  });
}
app.get('/health', healthHandler);
app.get('/api/health', healthHandler);

// ---------- Admin Auth Endpoints (Public) ----------
app.get('/api/admin/auth/status', (req, res) => {
  res.json({ ok: true, ...getAuthStatusForRequest(req) });
});

app.post('/api/admin/auth/login', loginLimiter, (req, res) => {
  if (isProductionMissingPassword()) {
    return res.status(503).json({
      ok: false,
      error: 'Server misconfigured: ADMIN_PASSWORD must be configured in production.',
    });
  }

  if (!isAdminPasswordConfigured()) {
    return res.json({ ok: true, required: false, authenticated: true });
  }

  const clientIp = normalizeClientIp(req.ip || req.socket?.remoteAddress);
  const lock = checkLoginLockout(clientIp);
  if (lock.locked) {
    return res.status(429).json({
      ok: false,
      error: `Account temporarily locked due to failed attempts. Retry in ${lock.retryAfterSeconds}s.`,
      retryAfter: lock.retryAfterSeconds,
    });
  }

  const password = req.body?.password || '';
  if (!verifyAdminPassword(password)) {
    recordFailedLogin(clientIp);
    addLog({
      appName: 'Admin Auth',
      event: 'admin_login_failed',
      status: 'err',
      detail: `Failed login from ${clientIp}`,
    });
    return res.status(401).json({ ok: false, error: 'Invalid admin password.' });
  }

  clearFailedLogins(clientIp);
  const session = signAdminToken();
  setSessionCookie(res, session.token, session.maxAgeMs);
  addLog({
    appName: 'Admin Auth',
    event: 'admin_login',
    status: 'ok',
    detail: `Signed in from ${clientIp}`,
  });

  return res.json({
    ok: true,
    authenticated: true,
    token: session.token,
    expiresAt: session.expiresAt,
  });
});

app.post('/api/admin/auth/logout', (req, res) => {
  const token = extractAdminToken(req);
  if (token) revokeAdminToken(token);
  clearSessionCookie(res);
  res.json({ ok: true });
});

// ---------- Public Protected API v1 (Strictly requires x-api-key) ----------
function authenticateAppSlug(req, res, next) {
  const providedKey = extractApiKey(req);
  const targetApp = getAppBySlug(req.params.slug);
  const matchedKey = providedKey && targetApp ? verifyAppApiKey(targetApp, providedKey) : null;

  if (!matchedKey) {
    addLog({
      appId: targetApp?.id || null,
      appName: targetApp?.name || req.params.slug || 'Unknown',
      event: 'invalid_key',
      status: 'err',
      detail: providedKey ? 'Invalid API key' : 'Missing API key',
    });
    return res.status(401).json({
      ok: false,
      error: 'Unauthorized: invalid or missing API key for this endpoint.',
    });
  }

  req.targetApp = targetApp;
  req.matchedApiKey = matchedKey;
  return next();
}

function authenticateByKeyOnly(req, res, next) {
  const providedKey = extractApiKey(req);
  const targetApp = findAppByApiKey(providedKey);

  if (!targetApp) {
    addLog({
      appName: 'Gateway',
      event: 'invalid_key',
      status: 'err',
      detail: providedKey ? 'Invalid API key' : 'Missing API key',
    });
    return res.status(401).json({
      ok: false,
      error: 'Unauthorized: invalid or missing x-api-key.',
    });
  }

  req.targetApp = targetApp;
  return next();
}

app.post('/api/v1/apps/:slug/send', enforceApiIpAllowlist, sendLimiter, authenticateAppSlug, (req, res) => {
  handleSendSmsForApp(req.targetApp, req.body, res);
});

app.post('/api/v1/apps/:slug/send-sms', enforceApiIpAllowlist, sendLimiter, authenticateAppSlug, (req, res) => {
  handleSendSmsForApp(req.targetApp, req.body, res);
});

app.post('/api/v1/apps/:slug/send-bulk', enforceApiIpAllowlist, bulkLimiter, authenticateAppSlug, (req, res) => {
  handleSendBulkSmsForApp(req.targetApp, req.body, res);
});

app.post('/api/v1/apps/:slug/send-group', enforceApiIpAllowlist, sendLimiter, authenticateAppSlug, (req, res) => {
  handleSendSmsForApp(req.targetApp, req.body, res);
});

app.post('/api/v1/apps/:slug/send-media', enforceApiIpAllowlist, sendLimiter, authenticateAppSlug, (req, res) => {
  handleSendSmsForApp(req.targetApp, req.body, res);
});

app.get('/api/v1/apps/:slug/groups', enforceApiIpAllowlist, authenticateAppSlug, async (req, res) => {
  try {
    const groups = await listGroups({
      senderId: req.query.senderId || null,
      refresh: req.query.refresh === '1' || req.query.refresh === 'true',
    });
    res.json({ ok: true, count: groups.length, groups });
  } catch (err) {
    res.status(502).json({ ok: false, error: err?.message || 'Failed to fetch WhatsApp groups.' });
  }
});

app.get('/api/v1/apps/:slug/chats', enforceApiIpAllowlist, authenticateAppSlug, async (req, res) => {
  try {
    const chats = await listChats({
      senderId: req.query.senderId || null,
      type: req.query.type || 'all',
      refresh: req.query.refresh === '1' || req.query.refresh === 'true',
    });
    res.json({ ok: true, count: chats.length, chats });
  } catch (err) {
    res.status(502).json({ ok: false, error: err?.message || 'Failed to fetch WhatsApp chats.' });
  }
});

app.get('/api/v1/apps/:slug/chats/:chatId/messages', enforceApiIpAllowlist, authenticateAppSlug, async (req, res) => {
  try {
    const messages = await listChatMessages({
      chatId: decodeURIComponent(req.params.chatId),
      senderId: req.query.senderId || null,
      limit: req.query.limit || 50,
    });
    res.json({ ok: true, chatId: decodeURIComponent(req.params.chatId), count: messages.length, messages });
  } catch (err) {
    res.status(502).json({ ok: false, error: err?.message || 'Failed to fetch chat messages.' });
  }
});

app.post('/api/v1/send', enforceApiIpAllowlist, sendLimiter, authenticateByKeyOnly, (req, res) => {
  handleSendSmsForApp(req.targetApp, req.body, res);
});

app.post('/api/v1/send-sms', enforceApiIpAllowlist, sendLimiter, authenticateByKeyOnly, (req, res) => {
  handleSendSmsForApp(req.targetApp, req.body, res);
});

app.post('/api/v1/send-bulk', enforceApiIpAllowlist, bulkLimiter, authenticateByKeyOnly, (req, res) => {
  handleSendBulkSmsForApp(req.targetApp, req.body, res);
});

app.post('/api/v1/send-group', enforceApiIpAllowlist, sendLimiter, authenticateByKeyOnly, (req, res) => {
  handleSendSmsForApp(req.targetApp, req.body, res);
});

app.post('/api/v1/send-media', enforceApiIpAllowlist, sendLimiter, authenticateByKeyOnly, (req, res) => {
  handleSendSmsForApp(req.targetApp, req.body, res);
});

app.get('/api/v1/groups', enforceApiIpAllowlist, authenticateByKeyOnly, async (req, res) => {
  try {
    const groups = await listGroups({
      senderId: req.query.senderId || null,
      refresh: req.query.refresh === '1' || req.query.refresh === 'true',
    });
    res.json({ ok: true, count: groups.length, groups });
  } catch (err) {
    res.status(502).json({ ok: false, error: err?.message || 'Failed to fetch WhatsApp groups.' });
  }
});

app.get('/api/v1/chats', enforceApiIpAllowlist, authenticateByKeyOnly, async (req, res) => {
  try {
    const chats = await listChats({
      senderId: req.query.senderId || null,
      type: req.query.type || 'all',
      refresh: req.query.refresh === '1' || req.query.refresh === 'true',
    });
    res.json({ ok: true, count: chats.length, chats });
  } catch (err) {
    res.status(502).json({ ok: false, error: err?.message || 'Failed to fetch WhatsApp chats.' });
  }
});

app.get('/api/v1/chats/:chatId/messages', enforceApiIpAllowlist, authenticateByKeyOnly, async (req, res) => {
  try {
    const messages = await listChatMessages({
      chatId: decodeURIComponent(req.params.chatId),
      senderId: req.query.senderId || null,
      limit: req.query.limit || 50,
    });
    res.json({ ok: true, chatId: decodeURIComponent(req.params.chatId), count: messages.length, messages });
  } catch (err) {
    res.status(502).json({ ok: false, error: err?.message || 'Failed to fetch chat messages.' });
  }
});

// ---------- Protected Admin Dashboard API ----------
app.get('/api/admin/overview', requireAdminAuth, (req, res) => {
  res.json({
    ok: true,
    baseUrl: getBaseUrl(req),
    passwordProtected: isAdminPasswordConfigured(),
    defaultTemplate: DEFAULT_TEMPLATE,
    whatsapp: getWhatsAppStatus(),
    pool: getSenderPoolSnapshot(),
    settings: getSettings(),
    stats: getSummaryStats(),
    apps: listApps(),
    logs: listLogs(50),
  });
});

// Multi-Sender Pool Management
app.get('/api/admin/groups', requireAdminAuth, async (req, res) => {
  try {
    const groups = await listGroups({
      senderId: req.query.senderId || null,
      refresh: req.query.refresh === '1' || req.query.refresh === 'true',
    });
    res.json({ ok: true, groups });
  } catch (err) {
    res.status(502).json({ ok: false, error: err?.message || 'Failed to load groups.' });
  }
});

app.get('/api/admin/chats', requireAdminAuth, async (req, res) => {
  try {
    const chats = await listChats({
      senderId: req.query.senderId || null,
      type: req.query.type || 'all',
      refresh: req.query.refresh === '1' || req.query.refresh === 'true',
    });
    res.json({ ok: true, chats });
  } catch (err) {
    res.status(502).json({ ok: false, error: err?.message || 'Failed to load chats.' });
  }
});

app.get('/api/admin/chats/:chatId/messages', requireAdminAuth, async (req, res) => {
  try {
    const chatId = decodeURIComponent(req.params.chatId);
    const messages = await listChatMessages({
      chatId,
      senderId: req.query.senderId || null,
      limit: req.query.limit || 50,
    });
    res.json({ ok: true, chatId, messages });
  } catch (err) {
    res.status(502).json({ ok: false, error: err?.message || 'Failed to load messages.' });
  }
});

app.get('/api/admin/senders', requireAdminAuth, (_req, res) => {
  res.json({ ok: true, pool: getSenderPoolSnapshot(), whatsapp: getWhatsAppStatus() });
});

app.post('/api/admin/senders', requireAdminAuth, authLimiter, async (req, res) => {
  try {
    const result = await addAndPairSender({
      label: req.body?.label,
      phone: req.body?.phone,
    });
    res.status(201).json({ ok: true, ...result, whatsapp: getWhatsAppStatus() });
  } catch (err) {
    res.status(err.status || 500).json({
      ok: false,
      error: err?.message || 'Failed to add and pair sender.',
    });
  }
});

app.post('/api/admin/senders/:id/pair', requireAdminAuth, authLimiter, async (req, res) => {
  try {
    const result = await pairExistingSender(req.params.id, req.body?.phone);
    res.json({ ok: true, ...result, whatsapp: getWhatsAppStatus() });
  } catch (err) {
    res.status(err.status || 500).json({
      ok: false,
      error: err?.message || 'Failed to generate pairing code.',
    });
  }
});

app.patch('/api/admin/senders/:id', requireAdminAuth, async (req, res) => {
  try {
    let pool = null;
    if (typeof req.body?.paused === 'boolean') {
      pool = await toggleSenderPause(req.params.id, req.body.paused);
    }
    if (req.body?.label !== undefined) {
      pool = await updateSenderLabel(req.params.id, req.body.label);
    }
    res.json({ ok: true, pool: pool || getSenderPoolSnapshot(), whatsapp: getWhatsAppStatus() });
  } catch (err) {
    res.status(err.status || 400).json({ ok: false, error: err?.message || 'Update failed.' });
  }
});

app.delete('/api/admin/senders/:id', requireAdminAuth, async (req, res) => {
  try {
    const pool = await removeSender(req.params.id);
    res.json({ ok: true, pool, whatsapp: getWhatsAppStatus() });
  } catch (err) {
    res.status(err.status || 400).json({ ok: false, error: err?.message || 'Delete failed.' });
  }
});

// Settings (Anti-ban & Security)
app.get('/api/admin/settings', requireAdminAuth, (_req, res) => {
  res.json({ ok: true, settings: getSettings() });
});

app.patch('/api/admin/settings', requireAdminAuth, (req, res) => {
  const settings = updateSettings(req.body || {});
  addLog({
    appName: 'Security',
    event: 'settings_updated',
    status: 'ok',
    detail: 'Updated anti-ban / security settings',
  });
  res.json({ ok: true, settings });
});

// Apps Management
app.get('/api/admin/apps', requireAdminAuth, (_req, res) => {
  res.json({ ok: true, apps: listApps() });
});

app.post('/api/admin/apps', requireAdminAuth, (req, res) => {
  try {
    const result = createApp(req.body);
    addLog({
      appId: result.app.id,
      appName: result.app.name,
      event: 'app_created',
      status: 'ok',
      detail: `Endpoint /api/v1/apps/${result.app.slug}`,
    });
    res.status(201).json({ ok: true, ...result });
  } catch (err) {
    res.status(err.status || 400).json({ ok: false, error: err.message });
  }
});

app.patch('/api/admin/apps/:id', requireAdminAuth, (req, res) => {
  try {
    const updated = updateApp(req.params.id, req.body);
    addLog({
      appId: updated.id,
      appName: updated.name,
      event: 'app_updated',
      status: 'ok',
      detail: 'Updated settings or message template',
    });
    res.json({ ok: true, app: updated });
  } catch (err) {
    res.status(err.status || 400).json({ ok: false, error: err.message });
  }
});

app.post('/api/admin/apps/:id/keys', requireAdminAuth, (req, res) => {
  try {
    const result = createApiKeyForApp(req.params.id, req.body?.name);
    addLog({
      appId: result.app.id,
      appName: result.app.name,
      event: 'key_created',
      status: 'ok',
      detail: `Created key "${result.key.name}"`,
    });
    res.status(201).json({ ok: true, ...result });
  } catch (err) {
    res.status(err.status || 400).json({ ok: false, error: err.message });
  }
});

app.delete('/api/admin/apps/:id/keys/:keyId', requireAdminAuth, (req, res) => {
  try {
    const result = revokeApiKeyForApp(req.params.id, req.params.keyId);
    addLog({
      appId: result.app.id,
      appName: result.app.name,
      event: 'key_revoked',
      status: 'warn',
      detail: `Revoked key "${result.removedKey.name}"`,
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(err.status || 400).json({ ok: false, error: err.message });
  }
});

app.post('/api/admin/apps/:id/rotate-key', requireAdminAuth, (req, res) => {
  try {
    const result = rotateApiKey(req.params.id);
    addLog({
      appId: result.app.id,
      appName: result.app.name,
      event: 'key_rotated',
      status: 'warn',
      detail: 'Previous API key revoked',
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(err.status || 400).json({ ok: false, error: err.message });
  }
});

app.delete('/api/admin/apps/:id', requireAdminAuth, (req, res) => {
  try {
    const removed = deleteApp(req.params.id);
    addLog({
      appName: removed.name,
      event: 'app_deleted',
      status: 'warn',
      detail: `Removed /api/v1/apps/${removed.slug}`,
    });
    res.json({ ok: true, app: removed });
  } catch (err) {
    res.status(err.status || 400).json({ ok: false, error: err.message });
  }
});

app.post('/api/admin/apps/:id/test-send', requireAdminAuth, sendLimiter, (req, res) => {
  const targetApp = getAppById(req.params.id);
  if (!targetApp) {
    return res.status(404).json({ ok: false, error: 'App not found.' });
  }
  handleSendSmsForApp(targetApp, req.body, res, { isAdminTest: true });
});

app.post('/api/admin/apps/:id/test-send-bulk', requireAdminAuth, bulkLimiter, (req, res) => {
  const targetApp = getAppById(req.params.id);
  if (!targetApp) {
    return res.status(404).json({ ok: false, error: 'App not found.' });
  }
  handleSendBulkSmsForApp(targetApp, req.body, res);
});

app.get('/api/admin/logs', requireAdminAuth, (_req, res) => {
  res.json({ ok: true, logs: listLogs(50), stats: getSummaryStats() });
});

app.use('/api', (_req, res) => {
  res.status(404).json({ ok: false, error: 'API route not found.' });
});

app.get('*', (_req, res) => {
  res.sendFile(path.join(DIST_DIR, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`OpenWA-SMS running on port ${PORT} (env: ${process.env.NODE_ENV || 'development'})`);
  initWhatsApp().catch((err) => console.error('WhatsApp startup failed:', err));
});
