import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Copy,
  FileText,
  MessageSquare,
  Paperclip,
  RefreshCw,
  Search,
  Send,
  Users,
  X,
} from 'lucide-react';
import { Modal } from '../components/Modal';
import { apiRequest } from '../lib/api';
import {
  cn,
  copyToClipboard,
  fileToBase64,
  formatClockTime,
  formatRelativeTime,
  inferMediaTypeFromMime,
} from '../lib/utils';
import type { MediaType, SmsApp, WhatsAppChat, WhatsAppMessage, WhatsAppStatus } from '../types';

interface ChatsViewProps {
  apps: SmsApp[];
  whatsapp: WhatsAppStatus;
  onCreateApp: () => void;
  onActivityChanged: () => void;
  onCopied: (msg: string) => void;
}

type ChatFilter = 'all' | 'groups' | 'direct';

export function ChatsView({
  apps,
  whatsapp,
  onCreateApp,
  onActivityChanged,
  onCopied,
}: ChatsViewProps) {
  const [chats, setChats] = useState<WhatsAppChat[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [filter, setFilter] = useState<ChatFilter>('all');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');

  const [activeChat, setActiveChat] = useState<WhatsAppChat | null>(null);
  const [messages, setMessages] = useState<WhatsAppMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);

  const [selectedAppId, setSelectedAppId] = useState(apps[0]?.id || '');
  const [messageText, setMessageText] = useState('');
  const [rawMode, setRawMode] = useState(false);
  const [mediaType, setMediaType] = useState<MediaType>('document');
  const [mediaUrl, setMediaUrl] = useState('');
  const [mediaBase64, setMediaBase64] = useState('');
  const [mediaFileName, setMediaFileName] = useState('');
  const [mediaMime, setMediaMime] = useState('');
  const [showAttach, setShowAttach] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendResult, setSendResult] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null);

  useEffect(() => {
    if (apps.length && !apps.some((a) => a.id === selectedAppId)) {
      setSelectedAppId(apps[0].id);
    }
  }, [apps, selectedAppId]);

  const loadChats = useCallback(async (refresh = false) => {
    if (refresh) setSyncing(true);
    else setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{ ok: boolean; chats: WhatsAppChat[] }>(
        `/api/admin/chats${refresh ? '?refresh=1' : ''}`
      );
      setChats(res.chats || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load chats.');
    } finally {
      setLoading(false);
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    loadChats(false);
  }, [loadChats]);

  const loadMessages = useCallback(async (chat: WhatsAppChat) => {
    setLoadingMessages(true);
    try {
      const qs = chat.senderId && chat.senderId !== 'dev' ? `?senderId=${encodeURIComponent(chat.senderId)}` : '';
      const res = await apiRequest<{ ok: boolean; messages: WhatsAppMessage[] }>(
        `/api/admin/chats/${encodeURIComponent(chat.id)}/messages${qs}`
      );
      setMessages(res.messages || []);
    } catch {
      setMessages([]);
    } finally {
      setLoadingMessages(false);
    }
  }, []);

  const openChatThread = (chat: WhatsAppChat) => {
    setActiveChat(chat);
    setMessageText('');
    setRawMode(false);
    setMediaUrl('');
    setMediaBase64('');
    setMediaFileName('');
    setMediaMime('');
    setShowAttach(false);
    setSendResult(null);
    loadMessages(chat);
  };

  const handleFilePick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      setSendResult({ text: 'File size must be 15 MB or less.', tone: 'err' });
      return;
    }
    const b64 = await fileToBase64(file);
    setMediaBase64(b64);
    setMediaUrl('');
    setMediaFileName(file.name);
    setMediaMime(file.type || 'application/octet-stream');
    setMediaType(inferMediaTypeFromMime(file.type || ''));
    setSendResult(null);
  };

  const clearAttachment = () => {
    setMediaUrl('');
    setMediaBase64('');
    setMediaFileName('');
    setMediaMime('');
  };

  const filteredChats = useMemo(() => {
    const q = query.trim().toLowerCase();
    return chats.filter((c) => {
      if (filter === 'groups' && !c.isGroup) return false;
      if (filter === 'direct' && c.isGroup) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q) ||
        c.senderLabel.toLowerCase().includes(q)
      );
    });
  }, [chats, filter, query]);

  const groupCount = useMemo(() => chats.filter((c) => c.isGroup).length, [chats]);
  const directCount = useMemo(() => chats.filter((c) => !c.isGroup).length, [chats]);
  const activeApp = apps.find((a) => a.id === selectedAppId) || apps[0] || null;
  const hasAttachment = Boolean(mediaUrl.trim() || mediaBase64);

  const handleSendToChat = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeChat || !activeApp) return;
    setSending(true);
    setSendResult(null);
    try {
      const payload: Record<string, unknown> = {
        to: activeChat.id,
        senderId: activeChat.senderId !== 'dev' ? activeChat.senderId : undefined,
        message: messageText.trim(),
        raw: rawMode,
      };
      if (hasAttachment) {
        payload.mediaType = mediaType;
        if (mediaBase64) payload.mediaBase64 = mediaBase64;
        else if (mediaUrl.trim()) payload.mediaUrl = mediaUrl.trim();
        if (mediaFileName) payload.fileName = mediaFileName;
        if (mediaMime) payload.mimetype = mediaMime;
      }

      const res = await apiRequest<{ ok: boolean; message?: string }>(
        `/api/admin/apps/${activeApp.id}/test-send`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );
      setSendResult({
        text: res.message || `Sent to ${activeChat.name}`,
        tone: 'ok',
      });
      setMessageText('');
      clearAttachment();
      setShowAttach(false);
      await loadMessages(activeChat);
      onActivityChanged();
    } catch (err) {
      setSendResult({
        text: err instanceof Error ? err.message : 'Failed to send message.',
        tone: 'err',
      });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex w-full min-w-0 flex-col gap-4">
      {whatsapp.provider === 'meta' && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 text-[13px] text-amber-950">
          Official Meta Cloud API does not expose WhatsApp group lists or chat history. Switch{' '}
          <span className="font-mono">WHATSAPP_PROVIDER=baileys</span> to list and message groups.
        </div>
      )}

      <section className="flex w-full min-w-0 flex-col gap-3 rounded-2xl border border-zinc-200/80 bg-white p-4 shadow-xs sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-zinc-200 bg-zinc-50 p-1">
            {([
              ['all', `All (${chats.length})`],
              ['groups', `Groups (${groupCount})`],
              ['direct', `Direct (${directCount})`],
            ] as Array<[ChatFilter, string]>).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={cn(
                  'rounded-lg px-3 py-1.5 text-[12.5px] font-semibold transition-colors',
                  filter === id
                    ? 'border border-zinc-200/70 bg-white text-zinc-900 shadow-2xs'
                    : 'text-zinc-500 hover:text-zinc-900'
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative flex-1 sm:w-64">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-zinc-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search name or JID..."
                className="w-full rounded-lg border border-zinc-300 bg-white py-2 pr-3 pl-9 text-[13.5px] text-zinc-900 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/15"
              />
            </div>

            <button
              type="button"
              disabled={syncing}
              onClick={() => loadChats(true)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 text-[12.5px] font-semibold text-zinc-700 transition-colors hover:bg-zinc-100 active:scale-95 disabled:opacity-55"
            >
              <RefreshCw className={cn('size-3.5', syncing && 'animate-spin')} />
              <span className="hidden sm:inline">{syncing ? 'Syncing…' : 'Sync'}</span>
            </button>
          </div>
        </div>

        {error && (
          <p className="m-0 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] font-medium text-red-700">
            {error}
          </p>
        )}

        {loading ? (
          <div className="flex flex-col gap-2.5">
            <div className="h-16 rounded-xl bg-zinc-100" />
            <div className="h-16 rounded-xl bg-zinc-100" />
            <div className="h-16 rounded-xl bg-zinc-100" />
          </div>
        ) : filteredChats.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-zinc-200 px-6 py-12 text-center">
            <div className="grid size-11 place-items-center rounded-2xl border border-zinc-200 bg-zinc-50 text-zinc-400">
              <MessageSquare className="size-5" aria-hidden="true" />
            </div>
            <h3 className="mt-3 text-[15px] font-semibold text-zinc-900">No chats or groups found</h3>
            <p className="mt-1 max-w-sm text-[13px] text-zinc-500">
              Connect a WhatsApp number under Numbers and click Sync to load your groups and chats.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-zinc-100 overflow-hidden rounded-xl border border-zinc-200/80">
            {filteredChats.map((chat) => (
              <div
                key={`${chat.senderId}:${chat.id}`}
                className="flex flex-col gap-3 px-4 py-3.5 transition-colors hover:bg-zinc-50/70 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 items-start gap-3">
                  <div
                    className={cn(
                      'grid size-10 shrink-0 place-items-center rounded-xl border',
                      chat.isGroup
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : 'border-zinc-200 bg-zinc-50 text-zinc-600'
                    )}
                  >
                    {chat.isGroup ? (
                      <Users className="size-4.5" aria-hidden="true" />
                    ) : (
                      <MessageSquare className="size-4.5" aria-hidden="true" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-[14px] font-semibold text-zinc-900">
                        {chat.name}
                      </span>
                      <span className="rounded-full border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[10.5px] font-medium text-zinc-600">
                        {chat.isGroup
                          ? `${chat.participantsCount || 0} members`
                          : 'Direct'}
                      </span>
                      {chat.unreadCount > 0 && (
                        <span className="rounded-full bg-emerald-600 px-1.5 py-0.5 text-[10.5px] font-semibold text-white tabular-nums">
                          {chat.unreadCount}
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await copyToClipboard(chat.id);
                        if (ok) onCopied('Chat ID copied');
                      }}
                      className="mt-0.5 inline-flex max-w-full items-center gap-1 truncate font-mono text-[11.5px] text-zinc-500 hover:text-emerald-700"
                    >
                      <span className="truncate">{chat.id}</span>
                      <Copy className="size-3 shrink-0" aria-hidden="true" />
                    </button>

                    {(chat.lastMessage || chat.senderLabel) && (
                      <p className="m-0 mt-1 truncate text-[12px] text-zinc-500">
                        <span className="font-medium text-zinc-700">{chat.senderLabel}</span>
                        {chat.lastMessage ? ` · ${chat.lastMessage}` : ''}
                        {chat.lastMessageAt ? ` · ${formatRelativeTime(chat.lastMessageAt)}` : ''}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2 self-end sm:self-center">
                  <button
                    type="button"
                    onClick={() => openChatThread(chat)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-[12.5px] font-semibold text-white transition-colors hover:bg-emerald-700 active:scale-[0.98]"
                  >
                    <MessageSquare className="size-3.5" aria-hidden="true" />
                    Open Chat
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <Modal
        open={Boolean(activeChat)}
        onClose={() => setActiveChat(null)}
        size="lg"
        title={activeChat ? activeChat.name : 'Chat'}
        description={activeChat?.id}
        dismissable={!sending}
      >
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-zinc-500">
              Recent Messages ({messages.length})
            </span>
            <button
              type="button"
              disabled={loadingMessages}
              onClick={() => activeChat && loadMessages(activeChat)}
              className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-[11.5px] font-medium text-zinc-700 hover:bg-zinc-100"
            >
              <RefreshCw className={cn('size-3', loadingMessages && 'animate-spin')} />
              Refresh
            </button>
          </div>

          <div className="max-h-64 overflow-y-auto rounded-xl border border-zinc-200 bg-[#ebe6de] p-3.5">
            {loadingMessages ? (
              <p className="m-0 py-8 text-center text-[13px] text-zinc-500">Loading messages…</p>
            ) : messages.length === 0 ? (
              <p className="m-0 py-8 text-center text-[13px] text-zinc-600">
                No cached messages yet. New incoming and outgoing messages appear here automatically.
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={cn(
                      'max-w-[85%] rounded-xl px-3 py-2 text-[13px] shadow-2xs',
                      msg.fromMe
                        ? 'ml-auto rounded-tr-xs bg-[#d9fdd3] text-zinc-900'
                        : 'mr-auto rounded-tl-xs bg-white text-zinc-900'
                    )}
                  >
                    {!msg.fromMe && msg.senderName && (
                      <div className="mb-0.5 text-[11px] font-semibold text-emerald-700">
                        {msg.senderName}
                      </div>
                    )}
                    {msg.media && (
                      <div className="mb-1 flex items-center gap-1.5 rounded-md bg-black/5 px-2 py-1 text-[11.5px] font-medium text-zinc-800">
                        <FileText className="size-3.5 shrink-0 text-emerald-700" aria-hidden="true" />
                        <span className="truncate">
                          {msg.media.fileName || msg.type.toUpperCase()}
                        </span>
                      </div>
                    )}
                    {msg.text && <p className="m-0 whitespace-pre-wrap break-words">{msg.text}</p>}
                    <div className="mt-1 text-right text-[10px] text-zinc-500 tabular-nums">
                      {formatClockTime(msg.timestamp)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {!activeApp ? (
            <div className="flex flex-col items-center rounded-xl border border-dashed border-zinc-200 py-5 text-center">
              <p className="text-[13px] text-zinc-600">
                Create an app first to send messages from the console.
              </p>
              <button
                type="button"
                onClick={() => {
                  setActiveChat(null);
                  onCreateApp();
                }}
                className="mt-2.5 rounded-lg bg-emerald-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-emerald-700"
              >
                Create App
              </button>
            </div>
          ) : (
            <form onSubmit={handleSendToChat} className="flex flex-col gap-3 border-t border-zinc-100 pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <select
                  aria-label="Select app endpoint"
                  value={activeApp.id}
                  onChange={(e) => setSelectedAppId(e.target.value)}
                  className="rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-[12.5px] text-zinc-900 focus:border-emerald-600"
                >
                  {apps.map((a) => (
                    <option key={a.id} value={a.id}>
                      App: {a.name}
                    </option>
                  ))}
                </select>

                <div className="flex items-center gap-3">
                  <label className="flex cursor-pointer items-center gap-1.5 text-[12px] text-zinc-700">
                    <input
                      type="checkbox"
                      checked={rawMode}
                      onChange={(e) => setRawMode(e.target.checked)}
                      className="size-3.5 rounded accent-emerald-600"
                    />
                    <span>Raw</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowAttach((v) => !v)}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors',
                      showAttach || hasAttachment
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
                    )}
                  >
                    <Paperclip className="size-3.5" aria-hidden="true" />
                    {hasAttachment ? 'Attached' : 'Attach'}
                  </button>
                </div>
              </div>

              {showAttach && (
                <div className="flex flex-col gap-2.5 rounded-xl border border-zinc-200 bg-zinc-50 p-3">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <select
                      aria-label="Media type"
                      value={mediaType}
                      onChange={(e) => setMediaType(e.target.value as MediaType)}
                      className="rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-[12.5px] text-zinc-900"
                    >
                      <option value="document">Document (PDF, DOCX, etc.)</option>
                      <option value="image">Image (JPG, PNG, WebP)</option>
                      <option value="video">Video (MP4)</option>
                      <option value="audio">Audio (MP3, OGG)</option>
                    </select>
                    <input
                      type="file"
                      onChange={handleFilePick}
                      className="text-[12px] text-zinc-600 file:mr-2 file:rounded-md file:border-0 file:bg-emerald-600 file:px-2.5 file:py-1 file:text-[12px] file:font-semibold file:text-white"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="url"
                      value={mediaUrl}
                      onChange={(e) => {
                        setMediaUrl(e.target.value);
                        setMediaBase64('');
                      }}
                      placeholder="Or paste public https:// media URL..."
                      className="flex-1 rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-[12.5px] text-zinc-900"
                    />
                    {hasAttachment && (
                      <button
                        type="button"
                        onClick={clearAttachment}
                        aria-label="Clear attachment"
                        className="grid size-8 place-items-center rounded-lg border border-zinc-200 bg-white text-zinc-500 hover:text-red-600"
                      >
                        <X className="size-3.5" />
                      </button>
                    )}
                  </div>
                  {mediaFileName && (
                    <p className="m-0 truncate text-[11.5px] font-medium text-emerald-700">
                      File ready: {mediaFileName}
                    </p>
                  )}
                </div>
              )}

              <div className="flex items-end gap-2">
                <textarea
                  rows={2}
                  maxLength={4096}
                  required={!hasAttachment}
                  value={messageText}
                  onChange={(e) => setMessageText(e.target.value)}
                  placeholder={hasAttachment ? 'Optional caption...' : 'Type a message...'}
                  className="flex-1 resize-none rounded-lg border border-zinc-300 bg-white px-3 py-2 text-[13.5px] text-zinc-900 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/15"
                />
                <button
                  type="submit"
                  disabled={sending}
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-[13px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-55"
                >
                  <Send className="size-3.5" aria-hidden="true" />
                  {sending ? 'Sending…' : 'Send'}
                </button>
              </div>

              {sendResult && (
                <p
                  role="status"
                  className={cn(
                    'm-0 rounded-lg border px-3 py-2 text-[12.5px] font-medium',
                    sendResult.tone === 'ok'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-red-200 bg-red-50 text-red-700'
                  )}
                >
                  {sendResult.text}
                </p>
              )}
            </form>
          )}
        </div>
      </Modal>
    </div>
  );
}
