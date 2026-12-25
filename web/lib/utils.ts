import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const TEMPLATE_PRESETS: Record<'standard' | 'plain' | 'alert', string> = {
  standard: [
    '*{{appName}}*',
    '',
    '{{message}}',
  ].join('\n'),
  plain: '{{message}}',
  alert: [
    '*{{appName}} — Notification*',
    '',
    'Hi {{name}},',
    '',
    '{{message}}',
  ].join('\n'),
};

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

export function mergeTemplate(opts: {
  template: string;
  appName: string;
  sampleMessage?: string;
}): string {
  const sample =
    opts.sampleMessage?.trim() || 'Your order #1042 has shipped and will arrive tomorrow.';
  return (opts.template || TEMPLATE_PRESETS.standard)
    .replaceAll('{{appName}}', opts.appName || 'MyApp')
    .replaceAll('{{message}}', sample)
    .replaceAll('{{name}}', 'Alex');
}

export function formatClockTime(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function buildCurlSnippets(baseUrl: string, slug: string, apiKey = '<YOUR_API_KEY>') {
  const sendUrl = `${baseUrl}/api/v1/apps/${slug}/send`;
  const bulkUrl = `${baseUrl}/api/v1/apps/${slug}/send-bulk`;
  return {
    sendCurl: [
      `curl -X POST "${sendUrl}" \\`,
      `  -H "Content-Type: application/json" \\`,
      `  -H "x-api-key: ${apiKey}" \\`,
      `  -d '{"phone": "919876543210", "message": "Hello from WhatsApp SMS API!"}'`,
    ].join('\n'),
    bulkCurl: [
      `curl -X POST "${bulkUrl}" \\`,
      `  -H "Content-Type: application/json" \\`,
      `  -H "x-api-key: ${apiKey}" \\`,
      `  -d '{"phones": ["919876543210", "919812345678"], "message": "Flash sale starts now!"}'`,
    ].join('\n'),
  };
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      return true;
    } catch {
      return false;
    }
  }
}

export function formatRelativeTime(iso: string | null): string {
  if (!iso) return 'Never';
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}

export const EVENT_META: Record<string, { label: string; tone: 'ok' | 'warn' | 'err' | 'neutral' }> = {
  sms_sent: { label: 'SMS Sent', tone: 'ok' },
  bulk_sent: { label: 'Bulk Sent', tone: 'ok' },
  send_failed: { label: 'Send Failed', tone: 'err' },
  invalid_key: { label: 'Blocked Key', tone: 'err' },
  ip_blocked: { label: 'IP Blocked', tone: 'err' },
  admin_login: { label: 'Admin Login', tone: 'ok' },
  admin_login_failed: { label: 'Bad Login', tone: 'err' },
  settings_updated: { label: 'Settings', tone: 'neutral' },
  app_created: { label: 'App Created', tone: 'neutral' },
  app_updated: { label: 'App Updated', tone: 'neutral' },
  app_deleted: { label: 'App Deleted', tone: 'warn' },
  key_rotated: { label: 'Key Rotated', tone: 'warn' },
  key_created: { label: 'Key Created', tone: 'ok' },
  key_revoked: { label: 'Key Revoked', tone: 'warn' },
  pairing_requested: { label: 'Pairing Code', tone: 'neutral' },
  sender_paused: { label: 'Paused', tone: 'warn' },
  sender_resumed: { label: 'Resumed', tone: 'ok' },
  sender_banned: { label: 'Banned', tone: 'err' },
  sender_failover: { label: 'Failover', tone: 'warn' },
  disconnected: { label: 'Disconnected', tone: 'warn' },
};
