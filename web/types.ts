export type ViewId = 'overview' | 'auth' | 'chats' | 'apps' | 'test' | 'docs';

export interface WhatsAppGroup {
  id: string;
  name: string;
  participantsCount: number;
  announce: boolean;
  restrict: boolean;
  description: string;
  senderId: string;
  senderLabel: string;
}

export type MediaType = 'image' | 'video' | 'audio' | 'document';

export interface WhatsAppMessage {
  id: string;
  chatId: string;
  fromMe: boolean;
  sender: string;
  senderName: string;
  timestamp: string;
  type: 'text' | 'image' | 'video' | 'audio' | 'document' | 'sticker' | 'other';
  text: string;
  media: {
    mimetype: string | null;
    fileName: string | null;
    fileLength: number | null;
  } | null;
}

export interface WhatsAppChat {
  id: string;
  name: string;
  isGroup: boolean;
  unreadCount: number;
  lastMessageAt: string | null;
  lastMessage: string;
  participantsCount: number;
  senderId: string;
  senderLabel: string;
}

export type SenderState =
  | 'active'
  | 'cooldown'
  | 'paused'
  | 'connecting'
  | 'awaiting_code'
  | 'disconnected'
  | 'banned';

export interface AppStats {
  sent: number;
  failed: number;
}

export interface AppApiKey {
  id: string;
  name: string;
  keyPrefix: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface SmsApp {
  id: string;
  name: string;
  slug: string;
  apiKeyPrefix: string;
  apiKeys: AppApiKey[];
  messageTemplate: string;
  defaultCountryCode: string;
  stats: AppStats;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
}

export interface AppPayload {
  name: string;
  slug: string;
  defaultCountryCode: string;
  messageTemplate: string;
}

export interface SenderInfo {
  id: string;
  label: string;
  phone: string | null;
  status: SenderState;
  paused: boolean;
  ready: boolean;
  hasSession: boolean;
  pairingCode: string | null;
  pairingPhone: string | null;
  cooldownUntil: string | null;
  lastError: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  hourCount: number;
  dayCount: number;
  totalSent: number;
  totalFailed: number;
  maxPerHour: number;
  dailyCap: number;
}

export interface SenderPoolSnapshot {
  provider: 'baileys' | 'meta' | 'dev';
  ready: boolean;
  activeCount: number;
  cooldownCount: number;
  bannedCount: number;
  totalCount: number;
  rotationMode: string;
  senders: SenderInfo[];
}

export interface WhatsAppStatus {
  provider: 'baileys' | 'meta' | 'dev';
  status: string;
  ready: boolean;
  activeCount: number;
  totalCount: number;
  cooldownCount: number;
  bannedCount: number;
  rotationMode: string;
}

export interface GatewaySettings {
  ipAllowlistEnabled: boolean;
  ipAllowlist: string[];
  spintaxEnabled: boolean;
  recipientCooldownSeconds: number;
  minDelayMs: number;
  maxDelayMs: number;
  maxPerHour: number;
  dailyCap: number;
}

export interface SummaryStats {
  appsCount: number;
  sendersTotal: number;
  sendersActive: number;
  sent: number;
  failed: number;
  authDenied: number;
}

export interface ActivityLog {
  id: string;
  ts: string;
  appId: string | null;
  appName: string;
  senderLabel?: string;
  event: string;
  status: 'ok' | 'warn' | 'err';
  phone: string;
  detail: string;
}

export interface OverviewResponse {
  ok: boolean;
  baseUrl: string;
  passwordProtected: boolean;
  defaultTemplate: string;
  whatsapp: WhatsAppStatus;
  pool: SenderPoolSnapshot;
  settings: GatewaySettings;
  stats: SummaryStats;
  apps: SmsApp[];
  logs: ActivityLog[];
}

export interface AuthStatusResponse {
  ok: boolean;
  required: boolean;
  authenticated: boolean;
  productionMissingPassword: boolean;
}
