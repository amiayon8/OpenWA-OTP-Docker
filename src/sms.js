import crypto from 'node:crypto';
import { DEFAULT_TEMPLATE } from './store.js';

const recipientCooldowns = new Map();

const MAX_MESSAGE_LENGTH = 4096;
const MAX_BULK_RECIPIENTS = 50;

setInterval(() => {
  const now = Date.now();
  for (const [phone, until] of recipientCooldowns.entries()) {
    if (until <= now) recipientCooldowns.delete(phone);
  }
}, 60_000).unref();

export function normalizePhone(raw, defaultCountryCode = '91') {
  if (typeof raw !== 'string' && typeof raw !== 'number') return '';
  const digits = String(raw).replace(/\D/g, '');
  if (digits.length === 10 && defaultCountryCode) {
    return `${defaultCountryCode}${digits}`;
  }
  return digits;
}

export function isValidPhone(phone) {
  return phone.length >= 10 && phone.length <= 15;
}

export function resolveTarget(rawTarget, defaultCountryCode = '91') {
  const str = String(rawTarget || '').trim();
  if (!str) {
    return { ok: false, error: 'Recipient phone number or WhatsApp JID is required.' };
  }
  if (str.includes('@')) {
    const validJid = /^[a-zA-Z0-9._-]+@(g\.us|s\.whatsapp\.net|lid)$/.test(str);
    if (!validJid) {
      return { ok: false, error: 'Invalid WhatsApp group or chat JID.' };
    }
    return {
      ok: true,
      target: str,
      isJid: true,
      isGroup: str.endsWith('@g.us'),
      display: str,
    };
  }
  const phone = normalizePhone(str, defaultCountryCode);
  if (!isValidPhone(phone)) {
    return {
      ok: false,
      error: 'Provide a valid mobile number (e.g. 919876543210) or group JID.',
    };
  }
  return {
    ok: true,
    target: phone,
    isJid: false,
    isGroup: false,
    display: `+${phone}`,
  };
}

function pickRandom(items) {
  return items[crypto.randomInt(0, items.length)];
}

export function applyInlineSpintax(text) {
  return text.replace(/\{([^{}]+)\}/g, (match, group) => {
    if (!group.includes('|')) return match;
    const options = group.split('|').map((s) => s.trim()).filter(Boolean);
    if (options.length === 0) return match;
    return pickRandom(options);
  });
}

function replaceVariables(text, variables = {}) {
  let result = text;
  for (const [key, value] of Object.entries(variables)) {
    const safeKey = String(key).trim();
    if (!safeKey) continue;
    result = result.replaceAll(`{{${safeKey}}}`, String(value ?? ''));
  }
  return result;
}

export function buildSmsText({
  targetApp,
  message,
  variables,
  raw = false,
  spintaxEnabled = false,
}) {
  const rawMessage = typeof message === 'string' ? message.trim() : '';
  const vars = variables && typeof variables === 'object' && !Array.isArray(variables) ? variables : {};
  const hasVariables = Object.keys(vars).length > 0;
  const template = (targetApp.messageTemplate || DEFAULT_TEMPLATE).trim();
  const templateHasMessageSlot = template.includes('{{message}}');

  let finalBody = '';

  if (raw === true || targetApp.allowCustomMessage === false && !rawMessage) {
    if (raw === true) {
      finalBody = rawMessage;
    }
  }

  if (!finalBody) {
    if (rawMessage && !templateHasMessageSlot && !hasVariables) {
      finalBody = rawMessage;
    } else if (rawMessage && templateHasMessageSlot) {
      finalBody = template
        .replaceAll('{{appName}}', String(targetApp.name || 'App'))
        .replaceAll('{{message}}', rawMessage);
      if (hasVariables) {
        finalBody = replaceVariables(finalBody, vars);
      }
    } else if (rawMessage) {
      finalBody = rawMessage;
    } else if (hasVariables || !templateHasMessageSlot) {
      finalBody = template.replaceAll('{{appName}}', String(targetApp.name || 'App'));
      if (hasVariables) {
        finalBody = replaceVariables(finalBody, vars);
      }
    }
  }

  finalBody = finalBody.trim();
  if (!finalBody) {
    return { ok: false, error: 'Message content is required.' };
  }

  if (spintaxEnabled) {
    finalBody = applyInlineSpintax(finalBody);
  }

  if (finalBody.length > MAX_MESSAGE_LENGTH) {
    return {
      ok: false,
      error: `Message exceeds maximum length of ${MAX_MESSAGE_LENGTH} characters.`,
    };
  }

  return { ok: true, text: finalBody };
}

export function checkRecipientCooldown(phone, cooldownSeconds = 0) {
  if (cooldownSeconds <= 0) return { limited: false, retryAfter: 0 };
  const until = recipientCooldowns.get(phone);
  if (until && until > Date.now()) {
    return {
      limited: true,
      retryAfter: Math.ceil((until - Date.now()) / 1000),
    };
  }
  return { limited: false, retryAfter: 0 };
}

export function startRecipientCooldown(phone, cooldownSeconds = 0) {
  if (cooldownSeconds <= 0) return;
  recipientCooldowns.set(phone, Date.now() + cooldownSeconds * 1000);
}

const ALLOWED_MEDIA_TYPES = new Set(['image', 'video', 'audio', 'document']);

export function parseMediaPayload(payload = {}) {
  const rawType = String(payload?.mediaType || '').trim().toLowerCase();
  const rawUrl = String(payload?.mediaUrl || payload?.url || '').trim();
  const rawBase64 = String(payload?.mediaBase64 || payload?.base64 || '').trim();

  if (!rawType && !rawUrl && !rawBase64) {
    return { ok: true, media: null };
  }

  const type = ALLOWED_MEDIA_TYPES.has(rawType) ? rawType : 'document';

  if (!rawUrl && !rawBase64) {
    return { ok: false, error: 'Provide either "mediaUrl" or "mediaBase64" when sending media.' };
  }

  let url = '';
  let base64 = '';
  let detectedMime = '';

  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { ok: false, error: 'mediaUrl must use http:// or https://.' };
      }
      url = parsed.toString();
    } catch {
      return { ok: false, error: 'Provide a valid mediaUrl.' };
    }
  } else if (rawBase64) {
    const dataUrlMatch = /^data:([^;]+);base64,(.+)$/i.exec(rawBase64);
    if (dataUrlMatch) {
      detectedMime = dataUrlMatch[1];
      base64 = dataUrlMatch[2].replace(/\s+/g, '');
    } else {
      base64 = rawBase64.replace(/\s+/g, '');
    }
    if (!base64 || base64.length > 22_000_000) {
      return { ok: false, error: 'Invalid or oversized base64 media payload (max ~15MB).' };
    }
  }

  return {
    ok: true,
    media: {
      type,
      url: url || null,
      base64: base64 || null,
      mimetype: String(payload?.mimetype || detectedMime || '').trim().slice(0, 120) || null,
      fileName: String(payload?.fileName || payload?.filename || '').trim().slice(0, 160) || null,
      ptt: Boolean(payload?.ptt),
    },
  };
}

export function getBulkLimit() {
  return MAX_BULK_RECIPIENTS;
}
