import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { Paperclip, Plus, Send, Users, X } from 'lucide-react';
import { WhatsAppPreview } from '../components/WhatsAppPreview';
import { ApiError, apiRequest } from '../lib/api';
import {
  cn,
  extractTemplateVariables,
  fileToBase64,
  inferMediaTypeFromMime,
  mergeTemplate,
} from '../lib/utils';
import type { MediaType, SmsApp, WhatsAppGroup } from '../types';

interface TestConsoleViewProps {
  apps: SmsApp[];
  selectedAppId: string;
  onSelectApp: (id: string) => void;
  onCreateApp: () => void;
  onActivityChanged: () => void;
}

type SendMode = 'single' | 'bulk';

export function TestConsoleView({
  apps,
  selectedAppId,
  onSelectApp,
  onCreateApp,
  onActivityChanged,
}: TestConsoleViewProps) {
  const [mode, setMode] = useState<SendMode>('single');
  const [phone, setPhone] = useState('');
  const [groups, setGroups] = useState<WhatsAppGroup[]>([]);
  const [bulkPhonesText, setBulkPhonesText] = useState('');
  const [message, setMessage] = useState('Hello! Your order #1042 has been dispatched.');
  const [variables, setVariables] = useState<Record<string, string>>({});
  const [rawMode, setRawMode] = useState(false);
  const [showAttach, setShowAttach] = useState(false);
  const [mediaType, setMediaType] = useState<MediaType>('document');
  const [mediaUrl, setMediaUrl] = useState('');
  const [mediaBase64, setMediaBase64] = useState('');
  const [mediaFileName, setMediaFileName] = useState('');
  const [mediaMime, setMediaMime] = useState('');
  const [sending, setSending] = useState(false);
  const [sendMsg, setSendMsg] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null);
  const [lastStatus, setLastStatus] = useState('—');
  const [lastResponse, setLastResponse] = useState<string>('{ "ready": true }');

  useEffect(() => {
    if (!apps.length) return;
    if (!apps.some((a) => a.id === selectedAppId)) {
      onSelectApp(apps[0].id);
    }
  }, [apps, selectedAppId, onSelectApp]);

  useEffect(() => {
    apiRequest<{ ok: boolean; groups: WhatsAppGroup[] }>('/api/admin/groups')
      .then((res) => setGroups(res.groups || []))
      .catch(() => {});
  }, []);

  const activeApp = apps.find((a) => a.id === selectedAppId) || apps[0] || null;

  const templateVars = useMemo(
    () => (activeApp ? extractTemplateVariables(activeApp.messageTemplate || '') : []),
    [activeApp]
  );

  const hasMessageSlot = useMemo(() => {
    if (!activeApp) return true;
    const tpl = activeApp.messageTemplate || '';
    return tpl.includes('{{message}}') || templateVars.length === 0;
  }, [activeApp, templateVars]);

  const parsedBulkPhones = useMemo(
    () =>
      bulkPhonesText
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    [bulkPhonesText]
  );

  if (!activeApp) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-300 bg-white px-6 py-14 text-center">
        <div className="grid size-12 place-items-center rounded-2xl border border-zinc-200 bg-zinc-50 text-zinc-500">
          <Send className="size-5" aria-hidden="true" />
        </div>
        <h2 className="mt-4 text-[17px] font-semibold text-zinc-900">No app selected</h2>
        <p className="mt-1.5 max-w-sm text-[13.5px] text-zinc-500 text-pretty">
          Create a custom app first so you can test sending custom WhatsApp messages.
        </p>
        <button
          type="button"
          onClick={onCreateApp}
          className="mt-5 inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2.5 text-[13.5px] font-semibold text-white transition-colors hover:bg-emerald-700 active:scale-[0.98]"
        >
          <Plus className="size-4" aria-hidden="true" />
          Create First App
        </button>
      </div>
    );
  }

  const previewText = mergeTemplate({
    template: activeApp.messageTemplate,
    appName: activeApp.name,
    sampleMessage: message,
    variables,
    raw: rawMode,
  });

  const hasAttachment = Boolean(mediaUrl.trim() || mediaBase64);

  const handleFilePick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      setSendMsg({ text: 'File size must be 15 MB or less.', tone: 'err' });
      return;
    }
    const b64 = await fileToBase64(file);
    setMediaBase64(b64);
    setMediaUrl('');
    setMediaFileName(file.name);
    setMediaMime(file.type || 'application/octet-stream');
    setMediaType(inferMediaTypeFromMime(file.type || ''));
    setSendMsg(null);
  };

  const clearAttachment = () => {
    setMediaUrl('');
    setMediaBase64('');
    setMediaFileName('');
    setMediaMime('');
  };

  const handleSend = async (e: FormEvent) => {
    e.preventDefault();
    setSending(true);
    setSendMsg(null);
    try {
      const payloadVars: Record<string, string> = {};
      if (!rawMode) {
        for (const key of templateVars) {
          if (variables[key]?.trim()) {
            payloadVars[key] = variables[key].trim();
          }
        }
      }

      const url =
        mode === 'bulk'
          ? `/api/admin/apps/${activeApp.id}/test-send-bulk`
          : `/api/admin/apps/${activeApp.id}/test-send`;

      const body: Record<string, unknown> =
        mode === 'bulk'
          ? {
              phones: parsedBulkPhones,
              message: message.trim(),
              variables: payloadVars,
              raw: rawMode,
            }
          : {
              phone: phone.trim(),
              message: message.trim(),
              variables: payloadVars,
              raw: rawMode,
            };

      if (hasAttachment) {
        body.mediaType = mediaType;
        if (mediaBase64) body.mediaBase64 = mediaBase64;
        else if (mediaUrl.trim()) body.mediaUrl = mediaUrl.trim();
        if (mediaFileName) body.fileName = mediaFileName;
        if (mediaMime) body.mimetype = mediaMime;
      }

      const data = await apiRequest<Record<string, unknown>>(url, {
        method: 'POST',
        body: JSON.stringify(body),
      });

      const okText =
        mode === 'bulk'
          ? `Sent ${String(data.sent ?? 0)}/${String(data.total ?? 0)} messages.`
          : typeof data.message === 'string'
            ? data.message
            : 'Message sent on WhatsApp.';

      setSendMsg({ text: okText, tone: 'ok' });
      setLastStatus('200 OK');
      setLastResponse(JSON.stringify(data, null, 2));
      onActivityChanged();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to send message.';
      const status = err instanceof ApiError ? err.status : 500;
      const body = err instanceof ApiError ? err.data : { ok: false, error: msg };
      setSendMsg({ text: msg, tone: 'err' });
      setLastStatus(`${status} ERR`);
      setLastResponse(JSON.stringify(body, null, 2));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 items-start w-full min-w-0">
      <div className="w-full min-w-0 rounded-2xl border border-zinc-200/80 bg-white p-4 shadow-xs sm:p-6">
        <form onSubmit={handleSend} className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[12.5px] font-semibold text-zinc-700">Delivery Mode</span>
            <div className="inline-flex rounded-xl border border-zinc-200 bg-zinc-50 p-1">
              <button
                type="button"
                onClick={() => setMode('single')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-[12px] font-semibold transition-colors',
                  mode === 'single'
                    ? 'border border-zinc-200/70 bg-white text-zinc-900 shadow-2xs'
                    : 'text-zinc-500 hover:text-zinc-900'
                )}
              >
                <Send className="size-3" aria-hidden="true" />
                Single
              </button>
              <button
                type="button"
                onClick={() => setMode('bulk')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-[12px] font-semibold transition-colors',
                  mode === 'bulk'
                    ? 'border border-zinc-200/70 bg-white text-zinc-900 shadow-2xs'
                    : 'text-zinc-500 hover:text-zinc-900'
                )}
              >
                <Users className="size-3" aria-hidden="true" />
                Bulk
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="test-app" className="text-[12.5px] font-semibold text-zinc-700">
              Select App Endpoint
            </label>
            <select
              id="test-app"
              value={activeApp.id}
              onChange={(e) => onSelectApp(e.target.value)}
              className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2.5 text-[14px] text-zinc-900 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/15"
            >
              {apps.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} (/apps/{a.slug})
                </option>
              ))}
            </select>
          </div>

          {mode === 'single' ? (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="test-phone" className="text-[12.5px] font-semibold text-zinc-700">
                  Recipient Number or Group JID
                </label>
                {groups.length > 0 && (
                  <select
                    aria-label="Pick a WhatsApp group"
                    value={groups.some((g) => g.id === phone) ? phone : ''}
                    onChange={(e) => {
                      if (e.target.value) setPhone(e.target.value);
                    }}
                    className="max-w-[180px] truncate rounded-md border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[11.5px] text-zinc-700"
                  >
                    <option value="">Pick a group…</option>
                    {groups.map((g) => (
                      <option key={`${g.senderId}:${g.id}`} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <input
                id="test-phone"
                type="text"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="919876543210 or 120363...@g.us"
                className="w-full rounded-lg border border-zinc-300 bg-white px-3.5 py-2.5 text-[14px] text-zinc-900 tabular-nums focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/15"
              />
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="test-bulk-phones" className="text-[12.5px] font-semibold text-zinc-700">
                  Recipient Numbers (up to 50)
                </label>
                <span className="text-[11.5px] text-zinc-500 tabular-nums">
                  {parsedBulkPhones.length} {parsedBulkPhones.length === 1 ? 'number' : 'numbers'}
                </span>
              </div>
              <textarea
                id="test-bulk-phones"
                rows={3}
                required
                value={bulkPhonesText}
                onChange={(e) => setBulkPhonesText(e.target.value)}
                placeholder={'919876543210\n919812345678'}
                className="w-full resize-y rounded-lg border border-zinc-300 bg-white px-3.5 py-2.5 font-mono text-[13px] text-zinc-900 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/15"
              />
            </div>
          )}

          {!rawMode && templateVars.length > 0 && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {templateVars.map((varName) => (
                <div key={varName} className="flex flex-col gap-1">
                  <label
                    htmlFor={`var-${varName}`}
                    className="font-mono text-[12px] font-semibold text-zinc-700"
                  >
                    {`{{${varName}}}`}
                  </label>
                  <input
                    id={`var-${varName}`}
                    type="text"
                    value={variables[varName] || ''}
                    onChange={(e) =>
                      setVariables((prev) => ({ ...prev, [varName]: e.target.value }))
                    }
                    placeholder={`Enter ${varName}`}
                    className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-[13.5px] text-zinc-900 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/15"
                  />
                </div>
              ))}
            </div>
          )}

          {(rawMode || hasMessageSlot) && (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="test-message" className="text-[12.5px] font-semibold text-zinc-700">
                  {rawMode ? 'Raw Message' : 'Custom Message'}
                </label>
                <span className="text-[11px] text-zinc-400 tabular-nums">
                  {previewText.length}/4096
                </span>
              </div>
              <textarea
                id="test-message"
                rows={4}
                maxLength={4096}
                required={!hasAttachment && (rawMode || templateVars.length === 0)}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder={hasAttachment ? 'Optional caption...' : 'Type the message you want to send...'}
                className="w-full resize-y rounded-lg border border-zinc-300 bg-white px-3.5 py-2.5 text-[13.5px] leading-relaxed text-zinc-900 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/15"
              />
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex cursor-pointer items-center gap-2.5 text-[13px] text-zinc-700">
              <input
                type="checkbox"
                checked={rawMode}
                onChange={(e) => setRawMode(e.target.checked)}
                className="size-4 rounded accent-emerald-600"
              />
              <span>Send raw message (bypass template)</span>
            </label>

            <button
              type="button"
              onClick={() => setShowAttach((v) => !v)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors',
                showAttach || hasAttachment
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
              )}
            >
              <Paperclip className="size-3.5" aria-hidden="true" />
              {hasAttachment ? 'Media Attached' : 'Attach Media / Doc'}
            </button>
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

          <button
            type="submit"
            disabled={sending}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-[13.5px] font-semibold text-white transition-colors hover:bg-emerald-700 active:scale-[0.98] disabled:opacity-55"
          >
            <Send className="size-4" aria-hidden="true" />
            {sending
              ? 'Sending…'
              : mode === 'bulk'
                ? `Send Bulk (${parsedBulkPhones.length})`
                : 'Send Test Message'}
          </button>

          {sendMsg && (
            <p
              role="status"
              className={cn(
                'rounded-lg border px-3 py-2 text-[13px] font-medium',
                sendMsg.tone === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-red-200 bg-red-50 text-red-700'
              )}
            >
              {sendMsg.text}
            </p>
          )}
        </form>
      </div>

      <div className="flex w-full min-w-0 flex-col gap-4 rounded-2xl border border-zinc-200/80 bg-white p-4 shadow-xs sm:p-6">
        <div className="flex items-start justify-between gap-2 min-w-0">
          <div className="min-w-0">
            <h3 className="m-0 text-[15px] font-semibold text-zinc-900">Message Preview</h3>
            <p className="mt-0.5 text-[12.5px] text-zinc-500">
              Live WhatsApp bubble preview.
            </p>
          </div>
          <span className="shrink-0 rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-0.5 text-[11.5px] font-medium text-zinc-700 tabular-nums">
            {rawMode ? 'Raw' : 'Templated'} · {previewText.length}c
          </span>
        </div>

        <WhatsAppPreview
          template={activeApp.messageTemplate}
          appName={activeApp.name}
          sampleMessage={message}
          variables={variables}
          raw={rawMode}
          media={
            hasAttachment
              ? {
                  type: mediaType,
                  label: mediaFileName || mediaUrl || `${mediaType} attachment`,
                }
              : null
          }
        />

        <div className="w-full min-w-0 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950">
          <div className="flex items-center justify-between border-b border-zinc-800 bg-zinc-900 px-3.5 py-2 text-[12px] font-medium text-zinc-300">
            <span>Last API Response</span>
            <span className="font-mono text-[11.5px] text-zinc-400">{lastStatus}</span>
          </div>
          <pre className="m-0 max-w-full overflow-x-auto whitespace-pre-wrap break-words p-3.5 font-mono text-[12px] leading-relaxed text-zinc-100 sm:whitespace-pre sm:break-normal">
            {lastResponse}
          </pre>
        </div>
      </div>
    </div>
  );
}
