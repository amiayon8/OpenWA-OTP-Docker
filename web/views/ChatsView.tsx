import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Copy,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  Users,
} from 'lucide-react';
import { Modal } from '../components/Modal';
import { WhatsAppPreview } from '../components/WhatsAppPreview';
import { apiRequest } from '../lib/api';
import { cn, copyToClipboard, formatRelativeTime } from '../lib/utils';
import type { SmsApp, WhatsAppChat, WhatsAppStatus } from '../types';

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

  const [composeTarget, setComposeTarget] = useState<WhatsAppChat | null>(null);
  const [selectedAppId, setSelectedAppId] = useState(apps[0]?.id || '');
  const [messageText, setMessageText] = useState('');
  const [rawMode, setRawMode] = useState(false);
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

  const openCompose = (chat: WhatsAppChat) => {
    setComposeTarget(chat);
    setMessageText('');
    setRawMode(false);
    setSendResult(null);
  };

  const handleSendToChat = async (e: FormEvent) => {
    e.preventDefault();
    if (!composeTarget || !activeApp) return;
    setSending(true);
    setSendResult(null);
    try {
      const res = await apiRequest<{ ok: boolean; message?: string }>(
        `/api/admin/apps/${activeApp.id}/test-send`,
        {
          method: 'POST',
          body: JSON.stringify({
            to: composeTarget.id,
            senderId: composeTarget.senderId !== 'dev' ? composeTarget.senderId : undefined,
            message: messageText.trim(),
            raw: rawMode,
          }),
        }
      );
      setSendResult({
        text: res.message || `Sent to ${composeTarget.name}`,
        tone: 'ok',
      });
      setMessageText('');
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
                    onClick={() => openCompose(chat)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-[12.5px] font-semibold text-white transition-colors hover:bg-emerald-700 active:scale-[0.98]"
                  >
                    <Send className="size-3.5" aria-hidden="true" />
                    Message
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <Modal
        open={Boolean(composeTarget)}
        onClose={() => setComposeTarget(null)}
        size="lg"
        title={composeTarget ? `Message ${composeTarget.name}` : 'Send Message'}
        description={composeTarget?.id}
        dismissable={!sending}
      >
        {!activeApp ? (
          <div className="flex flex-col items-center py-6 text-center">
            <p className="text-[13.5px] text-zinc-600">
              Create an app first to send messages from the console.
            </p>
            <button
              type="button"
              onClick={() => {
                setComposeTarget(null);
                onCreateApp();
              }}
              className="mt-3 rounded-lg bg-emerald-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-emerald-700"
            >
              Create App
            </button>
          </div>
        ) : (
          <form
            onSubmit={handleSendToChat}
            className="grid gap-5 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]"
          >
            <div className="flex flex-col gap-3.5 min-w-0">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="chat-send-app" className="text-[12.5px] font-semibold text-zinc-700">
                  App Endpoint
                </label>
                <select
                  id="chat-send-app"
                  value={activeApp.id}
                  onChange={(e) => setSelectedAppId(e.target.value)}
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-[13.5px] text-zinc-900 focus:border-emerald-600"
                >
                  {apps.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} (/apps/{a.slug})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="chat-send-msg" className="text-[12.5px] font-semibold text-zinc-700">
                  Message
                </label>
                <textarea
                  id="chat-send-msg"
                  rows={5}
                  maxLength={4096}
                  required
                  value={messageText}
                  onChange={(e) => setMessageText(e.target.value)}
                  placeholder="Write your WhatsApp message..."
                  className="w-full resize-y rounded-lg border border-zinc-300 bg-white px-3 py-2.5 text-[13.5px] text-zinc-900 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/15"
                />
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-[13px] text-zinc-700">
                <input
                  type="checkbox"
                  checked={rawMode}
                  onChange={(e) => setRawMode(e.target.checked)}
                  className="size-4 rounded accent-emerald-600"
                />
                <span>Send raw message (bypass template)</span>
              </label>

              {sendResult && (
                <p
                  role="status"
                  className={cn(
                    'rounded-lg border px-3 py-2 text-[13px] font-medium',
                    sendResult.tone === 'ok'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-red-200 bg-red-50 text-red-700'
                  )}
                >
                  {sendResult.text}
                </p>
              )}

              <div className="mt-auto flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setComposeTarget(null)}
                  className="rounded-lg border border-zinc-300 bg-white px-4 py-2 text-[13px] font-semibold text-zinc-800 hover:bg-zinc-50"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={sending}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-55"
                >
                  <Send className="size-3.5" aria-hidden="true" />
                  {sending ? 'Sending…' : 'Send'}
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-2.5 min-w-0">
              <span className="text-[12.5px] font-semibold text-zinc-700">Preview</span>
              <WhatsAppPreview
                template={activeApp.messageTemplate}
                appName={activeApp.name}
                sampleMessage={messageText}
                raw={rawMode}
              />
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
