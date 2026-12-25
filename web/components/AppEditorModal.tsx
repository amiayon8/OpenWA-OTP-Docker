import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Modal } from './Modal';
import { WhatsAppPreview } from './WhatsAppPreview';
import { TEMPLATE_PRESETS, extractTemplateVariables, slugify } from '../lib/utils';
import type { AppPayload, SmsApp } from '../types';

interface AppEditorModalProps {
  open: boolean;
  editingApp: SmsApp | null;
  defaultTemplate: string;
  onClose: () => void;
  onSubmit: (payload: AppPayload, editingId: string | null) => Promise<void>;
}

const VARIABLES = ['{{appName}}', '{{message}}', '{{name}}', '{{orderId}}', '{{status}}'];

export function AppEditorModal({
  open,
  editingApp,
  defaultTemplate,
  onClose,
  onSubmit,
}: AppEditorModalProps) {
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [defaultCountryCode, setDefaultCountryCode] = useState('91');
  const [messageTemplate, setMessageTemplate] = useState(
    defaultTemplate || TEMPLATE_PRESETS.standard
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setError('');
    setSaving(false);
    if (editingApp) {
      setName(editingApp.name);
      setSlug(editingApp.slug);
      setSlugTouched(true);
      setDefaultCountryCode(editingApp.defaultCountryCode ?? '91');
      setMessageTemplate(editingApp.messageTemplate || defaultTemplate);
    } else {
      setName('');
      setSlug('');
      setSlugTouched(false);
      setDefaultCountryCode('91');
      setMessageTemplate(defaultTemplate || TEMPLATE_PRESETS.standard);
    }
  }, [open, editingApp, defaultTemplate]);

  const handleInsertVariable = (token: string) => {
    const el = textareaRef.current;
    if (!el) {
      setMessageTemplate((prev) => `${prev}${token}`);
      return;
    }
    const start = el.selectionStart ?? messageTemplate.length;
    const end = el.selectionEnd ?? messageTemplate.length;
    const next = messageTemplate.slice(0, start) + token + messageTemplate.slice(end);
    setMessageTemplate(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      await onSubmit(
        {
          name: name.trim(),
          slug: slugify(slug),
          defaultCountryCode: defaultCountryCode.replace(/\D/g, '').slice(0, 4),
          messageTemplate: messageTemplate.trim(),
        },
        editingApp?.id ?? null
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save app.');
    } finally {
      setSaving(false);
    }
  };

  const displaySlug = slugify(slug) || 'your-app';
  const detectedVars = extractTemplateVariables(messageTemplate);

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={editingApp ? `Edit ${editingApp.name}` : 'Create Custom App'}
      description="Configure endpoint path, default country code, and message wrapper template."
      dismissable={!saving}
    >
      <form onSubmit={handleSubmit} className="grid gap-5 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-4 min-w-0">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="editor-app-name" className="text-[12.5px] font-semibold text-zinc-700">
                App Name
              </label>
              <input
                id="editor-app-name"
                type="text"
                maxLength={40}
                required
                value={name}
                onChange={(e) => {
                  const val = e.target.value;
                  setName(val);
                  if (!slugTouched && !editingApp) setSlug(slugify(val));
                }}
                placeholder="e.g. MyStore"
                className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-[14px] text-zinc-900 transition-colors focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/15"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="editor-app-slug" className="text-[12.5px] font-semibold text-zinc-700">
                Endpoint Slug
              </label>
              <input
                id="editor-app-slug"
                type="text"
                maxLength={32}
                required
                value={slug}
                onChange={(e) => {
                  setSlugTouched(true);
                  setSlug(e.target.value);
                }}
                placeholder="mystore"
                className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 font-mono text-[13.5px] text-zinc-900 transition-colors focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/15"
              />
            </div>
          </div>

          <p className="-mt-2 text-[12px] text-zinc-500 break-all">
            Endpoint:{' '}
            <span className="font-mono text-zinc-800">/api/v1/apps/{displaySlug}/send</span>
          </p>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="editor-country-code" className="text-[12.5px] font-semibold text-zinc-700">
              Default Country Code (for 10-digit numbers)
            </label>
            <input
              id="editor-country-code"
              type="text"
              inputMode="numeric"
              maxLength={4}
              value={defaultCountryCode}
              onChange={(e) => setDefaultCountryCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="91 (leave empty for E.164 only)"
              className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 font-mono text-[13.5px] text-zinc-900 transition-colors focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/15"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="editor-template" className="text-[12.5px] font-semibold text-zinc-700">
                Message Template
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                {(['standard', 'plain', 'order', 'alert'] as const).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setMessageTemplate(TEMPLATE_PRESETS[preset])}
                    className="rounded-md border border-zinc-200 bg-zinc-50 px-2 py-1 text-[11.5px] font-medium capitalize text-zinc-600 transition-colors hover:border-emerald-200 hover:bg-emerald-50 hover:text-emerald-700 active:scale-95"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>
            <textarea
              ref={textareaRef}
              id="editor-template"
              rows={6}
              maxLength={2000}
              required
              value={messageTemplate}
              onChange={(e) => setMessageTemplate(e.target.value)}
              className="w-full resize-y rounded-lg border border-zinc-300 bg-white px-3 py-2.5 text-[13.5px] leading-relaxed text-zinc-900 transition-colors focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/15"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11.5px] text-zinc-500">Insert:</span>
                {VARIABLES.map((token) => (
                  <button
                    key={token}
                    type="button"
                    onClick={() => handleInsertVariable(token)}
                    className="rounded-md border border-zinc-200 bg-zinc-50 px-2 py-0.5 font-mono text-[11.5px] text-zinc-700 transition-colors hover:border-emerald-200 hover:bg-emerald-50 hover:text-emerald-700 active:scale-95"
                  >
                    {token}
                  </button>
                ))}
              </div>
              <span className="text-[11px] text-zinc-400 tabular-nums">
                {messageTemplate.length}/2000
              </span>
            </div>
            {detectedVars.length > 0 && (
              <p className="m-0 text-[11.5px] text-zinc-500">
                Custom variables:{' '}
                <span className="font-mono text-zinc-700">
                  {detectedVars.map((v) => `{{${v}}}`).join(', ')}
                </span>
              </p>
            )}
          </div>

          {error && (
            <p
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] font-medium text-red-700"
            >
              {error}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-3 min-w-0">
          <span className="text-[12.5px] font-semibold text-zinc-700">Live WhatsApp Preview</span>
          <WhatsAppPreview
            template={messageTemplate}
            appName={name.trim() || 'MyApp'}
          />
          <p className="text-[12px] text-zinc-500">
            Supports <span className="font-mono text-zinc-700">*bold*</span>,{' '}
            <span className="font-mono text-zinc-700">_italic_</span>,{' '}
            <span className="font-mono text-zinc-700">~strike~</span>,{' '}
            <span className="font-mono text-zinc-700">`code`</span>, and any{' '}
            <span className="font-mono text-zinc-700">{'{{variable}}'}</span>.
          </p>

          <div className="mt-auto flex flex-col-reverse gap-2 border-t border-zinc-100 pt-4 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center justify-center rounded-lg border border-zinc-300 bg-white px-4 py-2 text-[13.5px] font-semibold text-zinc-800 transition-colors hover:bg-zinc-50 active:scale-[0.98]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center justify-center rounded-lg bg-emerald-600 px-4 py-2 text-[13.5px] font-semibold text-white transition-colors hover:bg-emerald-700 active:scale-[0.98] disabled:opacity-50"
            >
              {saving ? 'Saving…' : editingApp ? 'Save Changes' : 'Create App & Key'}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
