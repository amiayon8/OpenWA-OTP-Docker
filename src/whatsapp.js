import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import {
  migrateLegacySingleSenderIfNeeded,
  listRawSenders,
  getSenderById,
  createSenderRecord,
  updateSenderRecord,
  deleteSenderRecord,
  recordSenderSendSuccess,
  recordSenderSendFailure,
  getLastUsedSenderId,
  getSettings,
  sanitizeSender,
  addLog,
} from './store.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const AUTH_ROOT_DIR = path.join(ROOT_DIR, 'auth_info');

const DEV_MODE = process.env.DEV_MODE === 'true';
const WHATSAPP_API_VERSION = process.env.WHATSAPP_API_VERSION || 'v21.0';
const WHATSAPP_PHONE_NUMBER_ID = process.env.WHATSAPP_PHONE_NUMBER_ID || '';
const WHATSAPP_ACCESS_TOKEN = process.env.WHATSAPP_ACCESS_TOKEN || '';
const WHATSAPP_TEMPLATE_NAME = process.env.WHATSAPP_TEMPLATE_NAME || 'otp_verification';
const WHATSAPP_TEMPLATE_LANG = process.env.WHATSAPP_TEMPLATE_LANG || 'en_US';

export const PROVIDER = DEV_MODE
  ? 'dev'
  : process.env.WHATSAPP_PROVIDER === 'meta'
    ? 'meta'
    : 'baileys';

// Runtime map: senderId -> { sock, ready, status, pairingCode, pairingPhone, pairingRequestedAt, gen, reconnectTimer, retries }
const runtimes = new Map();

// Sequential FIFO send queue for Baileys anti-ban jitter
let sendQueueChain = Promise.resolve();
let lastSendFinishedAt = 0;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomBetween(min, max) {
  if (max <= min) return min;
  return crypto.randomInt(min, max + 1);
}

function senderAuthDir(senderId) {
  return path.join(AUTH_ROOT_DIR, senderId);
}

function hasSavedSession(senderId) {
  return fs.existsSync(path.join(senderAuthDir(senderId), 'creds.json'));
}

function clearSenderAuthDir(senderId) {
  const dir = senderAuthDir(senderId);
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function formatJidPhone(jid) {
  if (!jid) return null;
  const digits = String(jid).split('@')[0].split(':')[0].replace(/\D/g, '');
  if (!digits) return null;
  if (digits.length === 12 && digits.startsWith('91')) {
    return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  }
  return `+${digits}`;
}

function getOrCreateRuntime(senderId) {
  let rt = runtimes.get(senderId);
  if (!rt) {
    rt = {
      sock: null,
      ready: false,
      status: 'disconnected',
      pairingCode: null,
      pairingPhone: null,
      pairingRequestedAt: null,
      gen: 0,
      reconnectTimer: null,
      retries: 0,
      chats: new Map(),
      groups: new Map(),
      messages: new Map(),
      groupsFetchedAt: 0,
    };
    runtimes.set(senderId, rt);
  }
  return rt;
}

const MAX_MESSAGES_PER_CHAT = 200;

function detectMessageType(msg) {
  const m = msg?.message;
  if (!m) return 'other';
  if (typeof m.conversation === 'string' || typeof m.extendedTextMessage?.text === 'string') return 'text';
  if (m.imageMessage) return 'image';
  if (m.videoMessage) return 'video';
  if (m.audioMessage) return 'audio';
  if (m.documentMessage) return 'document';
  if (m.stickerMessage) return 'sticker';
  return 'other';
}

function extractMediaMeta(msg) {
  const m = msg?.message;
  if (!m) return null;
  const media = m.imageMessage || m.videoMessage || m.audioMessage || m.documentMessage;
  if (!media) return null;
  return {
    mimetype: media.mimetype || null,
    fileName: media.fileName || null,
    fileLength: media.fileLength ? Number(media.fileLength) : null,
  };
}

function recordRuntimeMessage(rt, msg) {
  const chatId = String(msg?.key?.remoteJid || '').trim();
  if (!chatId || chatId === 'status@broadcast' || chatId.endsWith('@broadcast')) return;
  const id = msg?.key?.id || crypto.randomUUID();
  const tsMs = toTimestampMs(msg?.messageTimestamp) || Date.now();
  const entry = {
    id,
    chatId,
    fromMe: Boolean(msg?.key?.fromMe),
    sender: msg?.key?.participant || (msg?.key?.fromMe ? 'me' : chatId),
    senderName: msg?.pushName || '',
    timestamp: new Date(tsMs).toISOString(),
    tsMs,
    type: detectMessageType(msg),
    text: extractMessageText(msg),
    media: extractMediaMeta(msg),
  };

  const list = rt.messages.get(chatId) || [];
  if (list.some((item) => item.id === id)) return;
  list.push(entry);
  if (list.length > MAX_MESSAGES_PER_CHAT) {
    list.splice(0, list.length - MAX_MESSAGES_PER_CHAT);
  }
  rt.messages.set(chatId, list);
}

function extractMessageText(msg) {
  const m = msg?.message;
  if (!m) return '';
  if (typeof m.conversation === 'string') return m.conversation;
  if (typeof m.extendedTextMessage?.text === 'string') return m.extendedTextMessage.text;
  if (typeof m.imageMessage?.caption === 'string') return m.imageMessage.caption || '[Image]';
  if (typeof m.videoMessage?.caption === 'string') return m.videoMessage.caption || '[Video]';
  if (typeof m.documentMessage?.caption === 'string') return m.documentMessage.caption || '[Document]';
  if (m.imageMessage) return '[Image]';
  if (m.videoMessage) return '[Video]';
  if (m.audioMessage) return '[Audio]';
  if (m.documentMessage) return '[Document]';
  return '';
}

function toTimestampMs(rawTs) {
  if (!rawTs) return 0;
  const num = typeof rawTs === 'object' && typeof rawTs.toNumber === 'function'
    ? rawTs.toNumber()
    : Number(rawTs);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return num < 1e12 ? num * 1000 : num;
}

function upsertRuntimeChat(rt, chat) {
  const id = String(chat?.id || '').trim();
  if (!id || id === 'status@broadcast' || id.endsWith('@broadcast')) return;
  const isGroup = id.endsWith('@g.us');
  const existing = rt.chats.get(id) || {
    id,
    name: isGroup ? 'Unnamed Group' : formatJidPhone(id) || id.split('@')[0],
    isGroup,
    unreadCount: 0,
    lastMessageAt: 0,
    lastMessage: '',
  };

  const nextName = chat.name || chat.subject || chat.verifiedName;
  if (nextName) existing.name = String(nextName).slice(0, 100);
  if (typeof chat.unreadCount === 'number') existing.unreadCount = Math.max(0, chat.unreadCount);
  const ts = toTimestampMs(chat.conversationTimestamp || chat.lastMessageAt);
  if (ts > existing.lastMessageAt) existing.lastMessageAt = ts;
  if (typeof chat.lastMessage === 'string' && chat.lastMessage) {
    existing.lastMessage = chat.lastMessage.slice(0, 160);
  }
  rt.chats.set(id, existing);
}

async function refreshGroupsForSender(senderId) {
  const rt = runtimes.get(senderId);
  if (!rt?.sock || !rt.ready || typeof rt.sock.groupFetchAllParticipating !== 'function') {
    return [];
  }
  const map = await rt.sock.groupFetchAllParticipating();
  rt.groups.clear();
  for (const [jid, meta] of Object.entries(map || {})) {
    const entry = {
      id: jid,
      name: String(meta?.subject || 'Unnamed Group').slice(0, 100),
      participantsCount: Array.isArray(meta?.participants) ? meta.participants.length : 0,
      announce: Boolean(meta?.announce),
      restrict: Boolean(meta?.restrict),
      description: String(meta?.desc || '').slice(0, 240),
    };
    rt.groups.set(jid, entry);
    upsertRuntimeChat(rt, {
      id: jid,
      name: entry.name,
      conversationTimestamp: meta?.creation || 0,
    });
  }
  rt.groupsFetchedAt = Date.now();
  return Array.from(rt.groups.values());
}

function stopRuntimeSocket(senderId) {
  const rt = runtimes.get(senderId);
  if (!rt) return;
  if (rt.reconnectTimer) {
    clearTimeout(rt.reconnectTimer);
    rt.reconnectTimer = null;
  }
  rt.gen += 1;
  rt.ready = false;
  if (rt.sock) {
    try {
      rt.sock.ev.removeAllListeners();
      rt.sock.end?.(undefined);
    } catch {
      // ignore close errors
    }
    rt.sock = null;
  }
}

function isBanOrLogoutError(code, errMsg = '') {
  const lower = String(errMsg).toLowerCase();
  if (code === DisconnectReason.loggedOut || code === 401 || code === 403) return true;
  if (lower.includes('banned') || lower.includes('forbidden') || lower.includes('blocked')) return true;
  if (lower.includes('logged out') || lower.includes('device_removed')) return true;
  return false;
}

async function createBaileysSocketForSender(senderId, { onQrReady } = {}) {
  const sender = getSenderById(senderId);
  if (!sender) return null;

  stopRuntimeSocket(senderId);
  const rt = getOrCreateRuntime(senderId);
  const gen = rt.gen;

  const dir = senderAuthDir(senderId);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  rt.status = 'connecting';
  rt.ready = false;
  if (!sender.paused && sender.status !== 'banned') {
    updateSenderRecord(senderId, { status: 'connecting', lastError: null });
  }

  const { state: authState, saveCreds } = await useMultiFileAuthState(dir);
  const { version } = await fetchLatestBaileysVersion();

  if (gen !== rt.gen) return null;

  const nextSock = makeWASocket({
    version,
    auth: authState,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false,
    browser: ['OpenWA-SMS', 'Chrome', '1.0.0'],
  });
  rt.sock = nextSock;

  let qrNotified = false;
  nextSock.ev.on('creds.update', () => {
    if (gen === rt.gen) {
      saveCreds().catch(() => {});
    }
  });

  nextSock.ev.on('messaging-history.set', ({ chats = [], messages = [] }) => {
    if (gen !== rt.gen) return;
    for (const c of chats) upsertRuntimeChat(rt, c);
    for (const msg of messages) {
      const jid = msg?.key?.remoteJid;
      if (!jid) continue;
      recordRuntimeMessage(rt, msg);
      upsertRuntimeChat(rt, {
        id: jid,
        name: !msg.key.fromMe && !jid.endsWith('@g.us') ? msg.pushName : undefined,
        conversationTimestamp: msg.messageTimestamp,
        lastMessage: extractMessageText(msg),
      });
    }
  });

  nextSock.ev.on('chats.upsert', (chats) => {
    if (gen !== rt.gen) return;
    for (const c of chats || []) upsertRuntimeChat(rt, c);
  });

  nextSock.ev.on('chats.update', (updates) => {
    if (gen !== rt.gen) return;
    for (const u of updates || []) upsertRuntimeChat(rt, u);
  });

  nextSock.ev.on('messages.upsert', ({ messages }) => {
    if (gen !== rt.gen) return;
    for (const msg of messages || []) {
      const jid = msg?.key?.remoteJid;
      if (!jid) continue;
      recordRuntimeMessage(rt, msg);
      upsertRuntimeChat(rt, {
        id: jid,
        name: !msg.key.fromMe && !jid.endsWith('@g.us') ? msg.pushName : undefined,
        conversationTimestamp: msg.messageTimestamp,
        lastMessage: extractMessageText(msg),
      });
    }
  });

  nextSock.ev.on('groups.upsert', (groups) => {
    if (gen !== rt.gen) return;
    for (const g of groups || []) {
      if (!g?.id) continue;
      rt.groups.set(g.id, {
        id: g.id,
        name: String(g.subject || 'Unnamed Group').slice(0, 100),
        participantsCount: Array.isArray(g.participants) ? g.participants.length : 0,
        announce: Boolean(g.announce),
        restrict: Boolean(g.restrict),
        description: String(g.desc || '').slice(0, 240),
      });
      upsertRuntimeChat(rt, { id: g.id, name: g.subject });
    }
  });

  nextSock.ev.on('groups.update', (updates) => {
    if (gen !== rt.gen) return;
    for (const u of updates || []) {
      if (!u?.id) continue;
      const existing = rt.groups.get(u.id);
      if (existing && u.subject) {
        existing.name = String(u.subject).slice(0, 100);
        rt.groups.set(u.id, existing);
      }
      if (u.subject) upsertRuntimeChat(rt, { id: u.id, name: u.subject });
    }
  });

  nextSock.ev.on('connection.update', (update) => {
    if (gen !== rt.gen) return;
    const { connection, lastDisconnect, qr } = update;

    if (qr && !qrNotified) {
      qrNotified = true;
      onQrReady?.(nextSock);
    }

    if (connection === 'open') {
      rt.ready = true;
      rt.retries = 0;
      rt.status = 'active';
      rt.pairingCode = null;
      rt.pairingPhone = null;
      rt.pairingRequestedAt = null;
      const phone = formatJidPhone(nextSock.user?.id);
      const current = getSenderById(senderId);
      updateSenderRecord(senderId, {
        phone: phone || current?.phone || null,
        jid: nextSock.user?.id || null,
        status: current?.paused ? 'paused' : 'active',
        cooldownUntil: null,
        lastError: null,
      });
      console.log(`Sender connected [${senderId}]: ${current?.label || senderId}`);
      refreshGroupsForSender(senderId).catch(() => {});
    } else if (connection === 'close') {
      rt.ready = false;
      const code = lastDisconnect?.error?.output?.statusCode;
      const reasonMsg = lastDisconnect?.error?.message || `Disconnected (code ${code})`;
      const bannedOrLoggedOut = isBanOrLogoutError(code, reasonMsg);

      if (bannedOrLoggedOut) {
        const nextStatus = code === 403 || reasonMsg.toLowerCase().includes('ban') ? 'banned' : 'disconnected';
        rt.status = nextStatus;
        rt.pairingCode = null;
        rt.pairingPhone = null;
        if (nextStatus === 'banned') {
          updateSenderRecord(senderId, {
            status: 'banned',
            lastError: `WhatsApp restricted/banned this session (${code || '403'}).`,
          });
          addLog({
            appName: 'Sender Pool',
            senderLabel: getSenderById(senderId)?.label || senderId,
            event: 'sender_banned',
            status: 'err',
            detail: `Auto-removed from rotation (${code || '403'})`,
          });
        } else {
          clearSenderAuthDir(senderId);
          updateSenderRecord(senderId, {
            status: 'disconnected',
            lastError: 'Session logged out. Re-pair with a new code.',
          });
          addLog({
            appName: 'Sender Pool',
            senderLabel: getSenderById(senderId)?.label || senderId,
            event: 'disconnected',
            status: 'warn',
            detail: 'WhatsApp session logged out',
          });
        }
        return;
      }

      if (hasSavedSession(senderId) || rt.pairingCode) {
        rt.status = rt.pairingCode ? 'awaiting_code' : 'connecting';
        if (rt.retries >= 6) {
          rt.status = 'disconnected';
          updateSenderRecord(senderId, {
            status: 'disconnected',
            lastError: 'Max reconnect attempts reached. Re-link or restart.',
          });
          return;
        }
        rt.retries += 1;
        const backoffMs = Math.min(2000 * rt.retries, 15_000);
        rt.reconnectTimer = setTimeout(() => {
          if (gen === rt.gen) {
            createBaileysSocketForSender(senderId).catch((err) => {
              rt.status = 'disconnected';
              updateSenderRecord(senderId, {
                status: 'disconnected',
                lastError: err?.message || 'Reconnect failed',
              });
            });
          }
        }, backoffMs);
      } else {
        rt.status = 'disconnected';
        updateSenderRecord(senderId, { status: 'disconnected' });
      }
    }
  });

  return nextSock;
}

export async function initWhatsApp() {
  if (PROVIDER !== 'baileys') return;
  migrateLegacySingleSenderIfNeeded();

  const senders = listRawSenders();
  for (const sender of senders) {
    if (sender.status === 'banned') continue;
    if (hasSavedSession(sender.id)) {
      createBaileysSocketForSender(sender.id).catch((err) => {
        updateSenderRecord(sender.id, {
          status: 'disconnected',
          lastError: err?.message || 'Failed to restore session.',
        });
      });
    } else if (sender.status === 'active' || sender.status === 'connecting') {
      updateSenderRecord(sender.id, { status: 'disconnected' });
    }
  }
}

export function getSenderPoolSnapshot() {
  const settings = getSettings();
  const senders = listRawSenders().map((s) => {
    const rt = runtimes.get(s.id);
    const clean = sanitizeSender(s);
    let effectiveStatus = clean.status;
    if (rt?.pairingCode && !rt.ready) {
      effectiveStatus = 'awaiting_code';
    } else if (clean.status === 'active' && !rt?.ready) {
      effectiveStatus = rt?.status === 'connecting' ? 'connecting' : 'disconnected';
    }
    return {
      ...clean,
      status: effectiveStatus,
      ready: Boolean(rt?.ready && !s.paused && s.status !== 'banned' && s.status !== 'cooldown'),
      hasSession: hasSavedSession(s.id),
      pairingCode: rt?.pairingCode || null,
      pairingPhone: rt?.pairingPhone || null,
      maxPerHour: settings.maxPerHour,
      dailyCap: settings.dailyCap,
    };
  });

  const activeCount = senders.filter((s) => s.status === 'active' && s.ready).length;
  const cooldownCount = senders.filter((s) => s.status === 'cooldown').length;
  const bannedCount = senders.filter((s) => s.status === 'banned').length;
  const ready = PROVIDER !== 'baileys' ? true : activeCount > 0;

  return {
    provider: PROVIDER,
    ready,
    activeCount,
    cooldownCount,
    bannedCount,
    totalCount: senders.length,
    rotationMode: 'lru-round-robin',
    senders,
  };
}

// Backwards-compatible summary status for /health
export function getWhatsAppStatus() {
  const pool = getSenderPoolSnapshot();
  const primaryActive = pool.senders.find((s) => s.status === 'active' && s.ready) || pool.senders[0] || null;
  return {
    provider: pool.provider,
    status: pool.ready ? 'connected' : primaryActive?.status || 'disconnected',
    ready: pool.ready,
    activeCount: pool.activeCount,
    totalCount: pool.totalCount,
    cooldownCount: pool.cooldownCount,
    bannedCount: pool.bannedCount,
    rotationMode: pool.rotationMode,
  };
}

export async function addAndPairSender({ label, phone: rawPhone }) {
  if (PROVIDER !== 'baileys') {
    const err = new Error('Pairing codes are only used when WHATSAPP_PROVIDER=baileys.');
    err.status = 400;
    throw err;
  }

  const sender = createSenderRecord({ label });
  try {
    const result = await pairExistingSender(sender.id, rawPhone);
    return result;
  } catch (err) {
    // Clean up failed empty sender creation
    stopRuntimeSocket(sender.id);
    clearSenderAuthDir(sender.id);
    deleteSenderRecord(sender.id);
    throw err;
  }
}

export async function pairExistingSender(senderId, rawPhone) {
  if (PROVIDER !== 'baileys') {
    const err = new Error('Pairing codes are only used when WHATSAPP_PROVIDER=baileys.');
    err.status = 400;
    throw err;
  }

  const sender = getSenderById(senderId);
  if (!sender) {
    const err = new Error('Sender not found.');
    err.status = 404;
    throw err;
  }

  const digits = String(rawPhone || '').replace(/\D/g, '');
  const phone = digits.length === 10 ? `91${digits}` : digits;
  if (phone.length < 10 || phone.length > 15) {
    const err = new Error('Enter a valid sender number with country code (e.g. 919876543210).');
    err.status = 400;
    throw err;
  }

  stopRuntimeSocket(senderId);
  clearSenderAuthDir(senderId);
  const rt = getOrCreateRuntime(senderId);
  rt.pairingCode = null;
  rt.pairingPhone = `+${phone}`;
  rt.retries = 0;

  updateSenderRecord(senderId, {
    phone: `+${phone}`,
    status: 'connecting',
    paused: false,
    cooldownUntil: null,
    lastError: null,
  });

  const code = await new Promise((resolve, reject) => {
    let settled = false;
    let requested = false;
    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error('Timed out waiting for WhatsApp pairing handshake. Please retry.'));
      }
    }, 28_000);

    const requestCodeFromSocket = async (activeSock) => {
      if (settled || requested) return;
      requested = true;
      try {
        const rawCode = await activeSock.requestPairingCode(phone);
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          resolve(rawCode);
        }
      } catch (err) {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(err);
        }
      }
    };

    createBaileysSocketForSender(senderId, {
      onQrReady: (activeSock) => {
        setTimeout(() => requestCodeFromSocket(activeSock), 800);
      },
    })
      .then((activeSock) => {
        if (activeSock) {
          setTimeout(() => requestCodeFromSocket(activeSock), 4500);
        }
      })
      .catch((err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(err);
        }
      });
  });

  const formatted = String(code || '').match(/.{1,4}/g)?.join('-') || String(code || '');
  rt.pairingCode = formatted;
  rt.pairingRequestedAt = new Date().toISOString();
  rt.status = 'awaiting_code';

  addLog({
    appName: 'Sender Pool',
    senderLabel: sender.label,
    event: 'pairing_requested',
    status: 'ok',
    phone,
    detail: '8-digit pairing code generated',
  });

  return {
    senderId,
    pairingCode: formatted,
    phone: `+${phone}`,
    pool: getSenderPoolSnapshot(),
  };
}

export async function toggleSenderPause(senderId, paused) {
  const sender = getSenderById(senderId);
  if (!sender) {
    const err = new Error('Sender not found.');
    err.status = 404;
    throw err;
  }
  const rt = runtimes.get(senderId);
  const nextStatus = paused
    ? 'paused'
    : rt?.ready
      ? 'active'
      : 'disconnected';

  updateSenderRecord(senderId, {
    paused: Boolean(paused),
    status: sender.status === 'banned' ? 'banned' : nextStatus,
  });

  addLog({
    appName: 'Sender Pool',
    senderLabel: sender.label,
    event: paused ? 'sender_paused' : 'sender_resumed',
    status: paused ? 'warn' : 'ok',
    detail: paused ? 'Paused from rotation' : 'Returned to rotation',
  });

  return getSenderPoolSnapshot();
}

export async function updateSenderLabel(senderId, label) {
  const sender = updateSenderRecord(senderId, { label });
  if (!sender) {
    const err = new Error('Sender not found.');
    err.status = 404;
    throw err;
  }
  return getSenderPoolSnapshot();
}

export async function removeSender(senderId) {
  const sender = getSenderById(senderId);
  if (!sender) {
    const err = new Error('Sender not found.');
    err.status = 404;
    throw err;
  }

  const rt = runtimes.get(senderId);
  const activeSock = rt?.sock;
  stopRuntimeSocket(senderId);
  if (activeSock) {
    try {
      await activeSock.logout();
    } catch {
      // ignore if already closed
    }
  }
  runtimes.delete(senderId);
  clearSenderAuthDir(senderId);
  deleteSenderRecord(senderId);

  addLog({
    appName: 'Sender Pool',
    senderLabel: sender.label,
    event: 'disconnected',
    status: 'warn',
    detail: 'Sender removed & session cleared',
  });

  return getSenderPoolSnapshot();
}

// ---------- LRU Round-Robin Selection ----------
function getOrderedHealthyCandidates() {
  const settings = getSettings();
  const lastId = getLastUsedSenderId();
  const raw = listRawSenders();

  const healthy = [];
  for (const sender of raw) {
    const rt = runtimes.get(sender.id);
    if (sender.paused || sender.status === 'banned') continue;
    if (sender.status === 'cooldown' && sender.cooldownUntil && Date.now() < Date.parse(sender.cooldownUntil)) {
      continue;
    }
    if (!rt?.ready || !rt.sock) continue;

    // Enforce warm-up caps before selecting
    if (sender.counters.dayCount >= settings.dailyCap) {
      const tomorrow = new Date();
      tomorrow.setUTCHours(24, 0, 0, 0);
      updateSenderRecord(sender.id, {
        status: 'cooldown',
        cooldownUntil: tomorrow.toISOString(),
        lastError: `Daily cap reached (${settings.dailyCap}/${settings.dailyCap})`,
      });
      continue;
    }
    if (sender.counters.hourCount >= settings.maxPerHour) {
      const nextHour = new Date();
      nextHour.setUTCHours(nextHour.getUTCHours() + 1, 0, 0, 0);
      updateSenderRecord(sender.id, {
        status: 'cooldown',
        cooldownUntil: nextHour.toISOString(),
        lastError: `Hourly cap reached (${settings.maxPerHour}/${settings.maxPerHour})`,
      });
      continue;
    }
    healthy.push({ sender, sock: rt.sock });
  }

  // Sort oldest lastUsedAt first (LRU), placing never-used senders first
  healthy.sort((a, b) => {
    const tA = a.sender.lastUsedAt ? Date.parse(a.sender.lastUsedAt) : 0;
    const tB = b.sender.lastUsedAt ? Date.parse(b.sender.lastUsedAt) : 0;
    return tA - tB;
  });

  // Strict Round-Robin guarantee: never send twice in a row from the same number if another healthy number exists
  if (healthy.length >= 2 && lastId) {
    const lastIdx = healthy.findIndex((x) => x.sender.id === lastId);
    if (lastIdx === 0) {
      const [moved] = healthy.splice(0, 1);
      healthy.push(moved);
    }
  }

  return healthy;
}

function enqueueBaileysSend(taskFn) {
  const resultPromise = sendQueueChain.then(async () => {
    const settings = getSettings();
    const minDelay = settings.minDelayMs;
    const maxDelay = settings.maxDelayMs;

    if (lastSendFinishedAt > 0 && maxDelay > 0) {
      const targetGap = randomBetween(minDelay, maxDelay);
      const elapsed = Date.now() - lastSendFinishedAt;
      if (elapsed < targetGap) {
        await sleep(targetGap - elapsed);
      }
    }

    try {
      return await taskFn();
    } finally {
      lastSendFinishedAt = Date.now();
    }
  });

  // Keep chain alive even if a single send fails
  sendQueueChain = resultPromise.catch(() => {});
  return resultPromise;
}

async function sendViaMetaApi({ to, text, media = null }) {
  if (!WHATSAPP_PHONE_NUMBER_ID || !WHATSAPP_ACCESS_TOKEN) {
    throw new Error('Missing WHATSAPP_PHONE_NUMBER_ID or WHATSAPP_ACCESS_TOKEN in .env');
  }

  const url = `https://graph.facebook.com/${WHATSAPP_API_VERSION}/${WHATSAPP_PHONE_NUMBER_ID}/messages`;
  let bodyPayload;

  if (media) {
    if (!media.url) {
      const err = new Error('Meta Cloud API requires a public mediaUrl for media/document messages.');
      err.status = 400;
      throw err;
    }
    const mediaObj = { link: media.url };
    if (text && (media.type === 'image' || media.type === 'video' || media.type === 'document')) {
      mediaObj.caption = text;
    }
    if (media.type === 'document' && media.fileName) {
      mediaObj.filename = media.fileName;
    }
    bodyPayload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: media.type,
      [media.type]: mediaObj,
    };
  } else {
    bodyPayload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'text',
      text: {
        preview_url: false,
        body: text,
      },
    };
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${WHATSAPP_ACCESS_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(bodyPayload),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error?.message || `Meta API error (${response.status})`);
  }
  return { id: data?.messages?.[0]?.id ?? null, senderId: 'meta', senderLabel: 'Meta Cloud API' };
}

export async function listGroups({ senderId = null, refresh = false } = {}) {
  if (PROVIDER === 'dev') {
    return [
      {
        id: '120363042123456789@g.us',
        name: 'Customer Support Team',
        participantsCount: 14,
        announce: false,
        restrict: false,
        description: 'Internal support alerts & escalations',
        senderId: 'dev',
        senderLabel: 'DEV Simulator',
      },
      {
        id: '120363098765432100@g.us',
        name: 'VIP Order Alerts',
        participantsCount: 6,
        announce: true,
        restrict: false,
        description: 'Automated order notifications',
        senderId: 'dev',
        senderLabel: 'DEV Simulator',
      },
    ];
  }

  if (PROVIDER === 'meta') {
    return [];
  }

  const senders = listRawSenders().filter((s) => !senderId || s.id === senderId);
  const results = [];

  for (const s of senders) {
    const rt = runtimes.get(s.id);
    if (!rt?.ready || !rt.sock) continue;
    if (refresh || Date.now() - rt.groupsFetchedAt > 60_000) {
      await refreshGroupsForSender(s.id).catch(() => {});
    }
    for (const g of rt.groups.values()) {
      results.push({
        ...g,
        senderId: s.id,
        senderLabel: s.label,
      });
    }
  }

  return results.sort((a, b) => a.name.localeCompare(b.name));
}

export async function listChats({ senderId = null, type = 'all', refresh = false } = {}) {
  if (PROVIDER === 'dev') {
    const mockChats = [
      {
        id: '120363042123456789@g.us',
        name: 'Customer Support Team',
        isGroup: true,
        unreadCount: 2,
        lastMessageAt: new Date(Date.now() - 5 * 60_000).toISOString(),
        lastMessage: 'Order #1042 ticket resolved',
        participantsCount: 14,
        senderId: 'dev',
        senderLabel: 'DEV Simulator',
      },
      {
        id: '919876543210@s.whatsapp.net',
        name: 'Alex Rivera',
        isGroup: false,
        unreadCount: 0,
        lastMessageAt: new Date(Date.now() - 18 * 60_000).toISOString(),
        lastMessage: 'Thanks for the shipping update!',
        participantsCount: 0,
        senderId: 'dev',
        senderLabel: 'DEV Simulator',
      },
      {
        id: '120363098765432100@g.us',
        name: 'VIP Order Alerts',
        isGroup: true,
        unreadCount: 0,
        lastMessageAt: new Date(Date.now() - 45 * 60_000).toISOString(),
        lastMessage: 'New VIP order placed ($249.00)',
        participantsCount: 6,
        senderId: 'dev',
        senderLabel: 'DEV Simulator',
      },
    ];
    if (type === 'groups') return mockChats.filter((c) => c.isGroup);
    if (type === 'direct') return mockChats.filter((c) => !c.isGroup);
    return mockChats;
  }

  if (PROVIDER === 'meta') {
    return [];
  }

  await listGroups({ senderId, refresh });

  const senders = listRawSenders().filter((s) => !senderId || s.id === senderId);
  const results = [];

  for (const s of senders) {
    const rt = runtimes.get(s.id);
    if (!rt) continue;
    for (const c of rt.chats.values()) {
      if (type === 'groups' && !c.isGroup) continue;
      if (type === 'direct' && c.isGroup) continue;
      const groupMeta = c.isGroup ? rt.groups.get(c.id) : null;
      results.push({
        id: c.id,
        name: c.name,
        isGroup: c.isGroup,
        unreadCount: c.unreadCount || 0,
        lastMessageAt: c.lastMessageAt ? new Date(c.lastMessageAt).toISOString() : null,
        lastMessage: c.lastMessage || '',
        participantsCount: groupMeta?.participantsCount || 0,
        senderId: s.id,
        senderLabel: s.label,
      });
    }
  }

  return results.sort((a, b) => {
    const ta = a.lastMessageAt ? Date.parse(a.lastMessageAt) : 0;
    const tb = b.lastMessageAt ? Date.parse(b.lastMessageAt) : 0;
    if (tb !== ta) return tb - ta;
    return a.name.localeCompare(b.name);
  });
}

export async function listChatMessages({ chatId, senderId = null, limit = 50 } = {}) {
  const targetChatId = String(chatId || '').trim();
  if (!targetChatId) return [];

  const capped = Math.min(Math.max(Number(limit) || 50, 1), MAX_MESSAGES_PER_CHAT);

  if (PROVIDER === 'dev') {
    const now = Date.now();
    return [
      {
        id: 'dev_msg_1',
        chatId: targetChatId,
        fromMe: false,
        sender: targetChatId,
        senderName: targetChatId.endsWith('@g.us') ? 'Alex Rivera' : 'Customer',
        timestamp: new Date(now - 15 * 60_000).toISOString(),
        type: 'text',
        text: 'Hi! Can you share the latest order invoice?',
        media: null,
      },
      {
        id: 'dev_msg_2',
        chatId: targetChatId,
        fromMe: true,
        sender: 'me',
        senderName: 'You',
        timestamp: new Date(now - 10 * 60_000).toISOString(),
        type: 'document',
        text: 'Here is your invoice #1042.',
        media: { mimetype: 'application/pdf', fileName: 'invoice-1042.pdf', fileLength: 48210 },
      },
      {
        id: 'dev_msg_3',
        chatId: targetChatId,
        fromMe: false,
        sender: targetChatId,
        senderName: targetChatId.endsWith('@g.us') ? 'Alex Rivera' : 'Customer',
        timestamp: new Date(now - 5 * 60_000).toISOString(),
        type: 'text',
        text: 'Got it, thank you!',
        media: null,
      },
    ].slice(-capped);
  }

  if (PROVIDER === 'meta') {
    return [];
  }

  const senders = listRawSenders().filter((s) => !senderId || s.id === senderId);
  const collected = [];

  for (const s of senders) {
    const rt = runtimes.get(s.id);
    if (!rt) continue;
    const msgs = rt.messages.get(targetChatId);
    if (msgs && msgs.length > 0) {
      collected.push(...msgs);
    }
  }

  collected.sort((a, b) => a.tsMs - b.tsMs);
  return collected.slice(-capped).map(({ tsMs: _tsMs, ...rest }) => rest);
}

function buildBaileysMessageContent(text, media) {
  if (!media) {
    return { text };
  }
  const source = media.base64
    ? Buffer.from(media.base64, 'base64')
    : { url: media.url };

  if (media.type === 'image') {
    return {
      image: source,
      ...(text ? { caption: text } : {}),
      ...(media.mimetype ? { mimetype: media.mimetype } : {}),
    };
  }
  if (media.type === 'video') {
    return {
      video: source,
      ...(text ? { caption: text } : {}),
      ...(media.mimetype ? { mimetype: media.mimetype } : {}),
    };
  }
  if (media.type === 'audio') {
    return {
      audio: source,
      mimetype: media.mimetype || 'audio/mpeg',
      ptt: Boolean(media.ptt),
    };
  }
  return {
    document: source,
    mimetype: media.mimetype || 'application/octet-stream',
    fileName: media.fileName || 'document',
    ...(text ? { caption: text } : {}),
  };
}

export async function sendWhatsAppMessage({ to, text = '', media = null, senderId = null }) {
  const rawTarget = String(to || '').trim();
  const isJid = rawTarget.includes('@');
  const isGroup = rawTarget.endsWith('@g.us');
  const jid = isJid ? rawTarget : `${rawTarget}@s.whatsapp.net`;

  if (PROVIDER === 'dev') {
    const kind = media ? `${media.type} (${media.fileName || media.url || 'base64'})` : 'SMS';
    console.log(`[DEV_MODE] Simulated WhatsApp ${kind} to ${isJid ? rawTarget : `+${rawTarget}`}`);
    return { id: 'dev-mode', senderId: 'dev', senderLabel: 'DEV Simulator' };
  }

  if (PROVIDER === 'meta') {
    if (isGroup) {
      const err = new Error('Official Meta Cloud API does not support sending to WhatsApp groups.');
      err.status = 400;
      throw err;
    }
    return sendViaMetaApi({ to: rawTarget.split('@')[0], text, media });
  }

  return enqueueBaileysSend(async () => {
    let candidates = getOrderedHealthyCandidates();
    if (senderId) {
      const preferred = candidates.filter((c) => c.sender.id === senderId);
      const others = candidates.filter((c) => c.sender.id !== senderId);
      candidates = [...preferred, ...others];
    } else if (isGroup) {
      const inGroup = candidates.filter((c) => runtimes.get(c.sender.id)?.groups.has(jid));
      const others = candidates.filter((c) => !runtimes.get(c.sender.id)?.groups.has(jid));
      candidates = [...inGroup, ...others];
    }

    if (candidates.length === 0) {
      const err = new Error('No active WhatsApp sender available. Link a sender or wait for cooldown to reset.');
      err.status = 502;
      throw err;
    }

    let lastError = null;
    const messageContent = buildBaileysMessageContent(text, media);

    for (let i = 0; i < candidates.length; i += 1) {
      const { sender, sock } = candidates[i];
      try {
        if (!isJid && typeof sock.onWhatsApp === 'function') {
          const check = await sock.onWhatsApp(jid);
          const match = Array.isArray(check) ? check[0] : null;
          if (!match?.exists) {
            const notOnWaErr = new Error('This phone number is not registered on WhatsApp.');
            notOnWaErr.status = 400;
            notOnWaErr.isRecipientError = true;
            throw notOnWaErr;
          }
        }

        if (typeof sock.sendPresenceUpdate === 'function') {
          await sock.sendPresenceUpdate('composing', jid).catch(() => {});
          await sleep(randomBetween(1500, 3500));
          await sock.sendPresenceUpdate('paused', jid).catch(() => {});
        }

        const sent = await sock.sendMessage(jid, messageContent);
        recordSenderSendSuccess(sender.id);

        const rt = runtimes.get(sender.id);
        if (rt) {
          const preview = text || (media ? `[${media.type}] ${media.fileName || ''}`.trim() : '');
          recordRuntimeMessage(rt, {
            key: { id: sent?.key?.id || crypto.randomUUID(), remoteJid: jid, fromMe: true },
            messageTimestamp: Math.floor(Date.now() / 1000),
            message: media
              ? {
                  [`${media.type}Message`]: {
                    caption: text || undefined,
                    mimetype: media.mimetype || undefined,
                    fileName: media.fileName || undefined,
                  },
                }
              : { conversation: text },
          });
          upsertRuntimeChat(rt, {
            id: jid,
            conversationTimestamp: Math.floor(Date.now() / 1000),
            lastMessage: preview,
          });
        }

        return {
          id: sent?.key?.id ?? null,
          senderId: sender.id,
          senderLabel: sender.label,
        };
      } catch (err) {
        if (err?.isRecipientError) {
          throw err;
        }
        lastError = err;
        const code = err?.output?.statusCode;
        const msg = err?.message || 'Failed to send message';
        const banned = isBanOrLogoutError(code, msg);

        if (banned) {
          recordSenderSendFailure(sender.id, `Blocked/logged out (${code || '403'})`, { markStatus: 'banned' });
          stopRuntimeSocket(sender.id);
        } else {
          recordSenderSendFailure(sender.id, msg, { cooldownMinutes: 5 });
        }

        if (i < candidates.length - 1) {
          addLog({
            appName: 'Sender Pool',
            senderLabel: sender.label,
            event: 'sender_failover',
            status: 'warn',
            detail: `${banned ? 'Restricted/banned' : 'Send error'} — failing over to next sender`,
          });
        }
      }
    }

    const finalErr = new Error(lastError?.message || 'All active WhatsApp senders failed to deliver.');
    finalErr.status = 502;
    throw finalErr;
  });
}
