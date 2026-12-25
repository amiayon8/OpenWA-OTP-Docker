import { useEffect, useState } from 'react';
import { Copy, Lock, ShieldAlert } from 'lucide-react';
import { cn, copyToClipboard } from '../lib/utils';
import type { SmsApp } from '../types';

interface DocsViewProps {
  apps: SmsApp[];
  baseUrl: string;
  onCopied: (msg: string) => void;
}

type Lang = 'curl' | 'js' | 'node' | 'python';

function CodeCard({
  title,
  badge,
  code,
  onCopied,
}: {
  title: string;
  badge?: string;
  code: string;
  onCopied: (msg: string) => void;
}) {
  return (
    <div className="w-full min-w-0 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950">
      <div className="flex items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-900 px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-2">
          {badge && (
            <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-emerald-400">
              {badge}
            </span>
          )}
          <span className="truncate text-[12px] font-medium text-zinc-200">{title}</span>
        </div>
        <button
          type="button"
          onClick={async () => {
            const ok = await copyToClipboard(code);
            if (ok) onCopied(`${title} copied`);
          }}
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-[11.5px] font-medium text-zinc-200 transition-colors hover:bg-zinc-800 active:scale-95"
        >
          <Copy className="size-3" aria-hidden="true" />
          Copy
        </button>
      </div>
      <pre className="m-0 max-w-full overflow-x-auto whitespace-pre-wrap break-all p-3.5 font-mono text-[11.5px] leading-relaxed text-zinc-100 sm:whitespace-pre sm:break-normal sm:text-[12px]">
        {code}
      </pre>
    </div>
  );
}

export function DocsView({ apps, baseUrl, onCopied }: DocsViewProps) {
  const [lang, setLang] = useState<Lang>('curl');
  const [slug, setSlug] = useState(apps[0]?.slug || 'my-app');

  useEffect(() => {
    if (apps.length && !apps.some((a) => a.slug === slug)) {
      setSlug(apps[0].slug);
    }
  }, [apps, slug]);

  const sendUrl = `${baseUrl}/api/v1/apps/${slug}/send`;
  const bulkUrl = `${baseUrl}/api/v1/apps/${slug}/send-bulk`;

  const sendSnippets: Record<Lang, string> = {
    curl: [
      `curl -X POST "${sendUrl}" \\`,
      `  -H "Content-Type: application/json" \\`,
      `  -H "x-api-key: wa_live_YOUR_SECRET_KEY" \\`,
      `  -d '{"phone": "919876543210", "message": "Your order #1042 has shipped!"}'`,
    ].join('\n'),
    js: [
      `async function sendSms(phone, message) {`,
      `  const res = await fetch("${sendUrl}", {`,
      `    method: "POST",`,
      `    headers: {`,
      `      "Content-Type": "application/json",`,
      `      "x-api-key": "wa_live_YOUR_SECRET_KEY",`,
      `    },`,
      `    body: JSON.stringify({ phone, message }),`,
      `  });`,
      `  const data = await res.json();`,
      `  if (!res.ok) throw new Error(data.error || "Send failed");`,
      `  return data;`,
      `}`,
      ``,
      `sendSms("919876543210", "Your order #1042 has shipped!").then(console.log);`,
    ].join('\n'),
    node: [
      `const res = await fetch("${sendUrl}", {`,
      `  method: "POST",`,
      `  headers: {`,
      `    "Content-Type": "application/json",`,
      `    "x-api-key": process.env.WA_SMS_API_KEY,`,
      `  },`,
      `  body: JSON.stringify({`,
      `    phone: "919876543210",`,
      `    message: "Your order #1042 has shipped!",`,
      `  }),`,
      `});`,
      `const data = await res.json();`,
      `console.log(data);`,
    ].join('\n'),
    python: [
      `import os, requests`,
      ``,
      `res = requests.post(`,
      `    "${sendUrl}",`,
      `    headers={"x-api-key": os.environ["WA_SMS_API_KEY"]},`,
      `    json={"phone": "919876543210", "message": "Your order #1042 has shipped!"},`,
      `)`,
      `print(res.json())`,
    ].join('\n'),
  };

  const bulkSnippets: Record<Lang, string> = {
    curl: [
      `curl -X POST "${bulkUrl}" \\`,
      `  -H "Content-Type: application/json" \\`,
      `  -H "x-api-key: wa_live_YOUR_SECRET_KEY" \\`,
      `  -d '{"phones": ["919876543210", "919812345678"], "message": "Flash sale starts now!"}'`,
    ].join('\n'),
    js: [
      `async function sendBulkSms(phones, message) {`,
      `  const res = await fetch("${bulkUrl}", {`,
      `    method: "POST",`,
      `    headers: {`,
      `      "Content-Type": "application/json",`,
      `      "x-api-key": "wa_live_YOUR_SECRET_KEY",`,
      `    },`,
      `    body: JSON.stringify({ phones, message }),`,
      `  });`,
      `  const data = await res.json();`,
      `  if (!res.ok) throw new Error(data.error || "Bulk send failed");`,
      `  return data;`,
      `}`,
      ``,
      `sendBulkSms(["919876543210", "919812345678"], "Flash sale starts now!").then(console.log);`,
    ].join('\n'),
    node: [
      `const res = await fetch("${bulkUrl}", {`,
      `  method: "POST",`,
      `  headers: {`,
      `    "Content-Type": "application/json",`,
      `    "x-api-key": process.env.WA_SMS_API_KEY,`,
      `  },`,
      `  body: JSON.stringify({`,
      `    phones: ["919876543210", "919812345678"],`,
      `    message: "Flash sale starts now!",`,
      `  }),`,
      `});`,
      `const data = await res.json();`,
      `console.log(data);`,
    ].join('\n'),
    python: [
      `import os, requests`,
      ``,
      `res = requests.post(`,
      `    "${bulkUrl}",`,
      `    headers={"x-api-key": os.environ["WA_SMS_API_KEY"]},`,
      `    json={`,
      `        "phones": ["919876543210", "919812345678"],`,
      `        "message": "Flash sale starts now!",`,
      `    },`,
      `)`,
      `print(res.json())`,
    ].join('\n'),
  };

  const sendResponseExample = JSON.stringify(
    {
      ok: true,
      app: slug,
      to: '+919876543210',
      message: 'Message sent to +919876543210 on WhatsApp.',
      messageId: '3EB0A1B2C3D4...',
    },
    null,
    2
  );

  const bulkResponseExample = JSON.stringify(
    {
      ok: true,
      app: slug,
      total: 2,
      sent: 2,
      failed: 0,
      results: [
        { phone: '+919876543210', ok: true, messageId: '3EB0A1B2C3D4...' },
        { phone: '+919812345678', ok: true, messageId: '3EB0F9E8D7C6...' },
      ],
    },
    null,
    2
  );

  const statusCodes = [
    { code: '200', meaning: 'Success — message delivered to WhatsApp' },
    { code: '400', meaning: 'Invalid phone number, empty message, or exceeds 4096 chars' },
    { code: '401', meaning: 'Missing, invalid, or wrong-app API key' },
    { code: '429', meaning: 'Rate limit or recipient cooldown active' },
    { code: '502', meaning: 'WhatsApp sender offline or delivery error' },
  ];

  return (
    <div className="flex w-full min-w-0 flex-col gap-4">
      <section className="w-full min-w-0 rounded-2xl border border-zinc-200/80 bg-white p-4 shadow-xs sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h2 className="m-0 text-[15px] font-semibold text-zinc-900">Quick Setup</h2>
            <p className="mt-0.5 text-[13px] text-zinc-500">
              Every request must include your app’s secret key via{' '}
              <span className="font-mono text-zinc-800">x-api-key</span> or{' '}
              <span className="font-mono text-zinc-800">Authorization: Bearer</span>.
            </p>
          </div>

          <div className="flex flex-wrap shrink-0 items-center gap-1 rounded-xl border border-zinc-200 bg-zinc-50 p-1">
            {([
              ['curl', 'cURL'],
              ['js', 'JS'],
              ['node', 'Node.js'],
              ['python', 'Python'],
            ] as Array<[Lang, string]>).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setLang(id)}
                className={cn(
                  'rounded-lg px-2.5 py-1 text-[12px] font-semibold transition-colors active:scale-95',
                  lang === id
                    ? 'bg-white text-zinc-900 shadow-2xs border border-zinc-200/70'
                    : 'text-zinc-500 hover:text-zinc-900'
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="min-w-0 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
              Base URL
            </span>
            <button
              type="button"
              onClick={async () => {
                const ok = await copyToClipboard(baseUrl);
                if (ok) onCopied('Base URL copied');
              }}
              className="mt-0.5 flex w-full items-center justify-between gap-2 text-left font-mono text-[12.5px] font-medium text-zinc-900 hover:text-emerald-700"
            >
              <span className="truncate">{baseUrl}</span>
              <Copy className="size-3.5 shrink-0 text-zinc-400" aria-hidden="true" />
            </button>
          </div>

          <div className="min-w-0 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5">
            <label
              htmlFor="docs-app-select"
              className="block text-[11px] font-semibold uppercase tracking-wide text-zinc-500"
            >
              Preview App Slug
            </label>
            {apps.length > 0 ? (
              <select
                id="docs-app-select"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                className="mt-0.5 w-full rounded-md border-0 bg-transparent p-0 font-mono text-[12.5px] font-medium text-zinc-900"
              >
                {apps.map((a) => (
                  <option key={a.id} value={a.slug}>
                    {a.name} ({a.slug})
                  </option>
                ))}
              </select>
            ) : (
              <p className="mt-0.5 font-mono text-[12.5px] font-medium text-zinc-700">my-app</p>
            )}
          </div>
        </div>
      </section>

      <section className="flex w-full min-w-0 flex-col gap-3 rounded-2xl border border-zinc-200/80 bg-white p-4 shadow-xs sm:p-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-700">
              POST
            </span>
            <h2 className="m-0 text-[15px] font-semibold text-zinc-900">Send Custom SMS</h2>
          </div>
          <p className="mt-1 break-all font-mono text-[12px] text-zinc-600">
            /api/v1/apps/{slug}/send
          </p>
          <p className="mt-1 text-[13px] text-zinc-500">
            Sends a custom message to a single WhatsApp number. Pass{' '}
            <span className="font-mono text-zinc-700">message</span>, optional template{' '}
            <span className="font-mono text-zinc-700">variables</span>, or{' '}
            <span className="font-mono text-zinc-700">raw: true</span> to bypass the app template.
          </p>
        </div>

        <CodeCard title="Request" badge="POST" code={sendSnippets[lang]} onCopied={onCopied} />
        <CodeCard title="200 OK Response" code={sendResponseExample} onCopied={onCopied} />
      </section>

      <section className="flex w-full min-w-0 flex-col gap-3 rounded-2xl border border-zinc-200/80 bg-white p-4 shadow-xs sm:p-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-700">
              POST
            </span>
            <h2 className="m-0 text-[15px] font-semibold text-zinc-900">Send Bulk SMS</h2>
          </div>
          <p className="mt-1 break-all font-mono text-[12px] text-zinc-600">
            /api/v1/apps/{slug}/send-bulk
          </p>
          <p className="mt-1 text-[13px] text-zinc-500">
            Queues the same message or template across up to 50 recipients per request, rotating
            automatically across active senders.
          </p>
        </div>

        <CodeCard title="Request" badge="POST" code={bulkSnippets[lang]} onCopied={onCopied} />
        <CodeCard title="200 OK Response" code={bulkResponseExample} onCopied={onCopied} />
      </section>

      <section className="flex w-full min-w-0 flex-col gap-3 rounded-2xl border border-zinc-200/80 bg-white p-4 shadow-xs sm:p-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-700">
              POST
            </span>
            <h2 className="m-0 text-[15px] font-semibold text-zinc-900">Send to Group</h2>
          </div>
          <p className="mt-1 break-all font-mono text-[12px] text-zinc-600">
            /api/v1/apps/{slug}/send-group
          </p>
          <p className="mt-1 text-[13px] text-zinc-500">
            Sends a message to a WhatsApp group JID (<span className="font-mono text-zinc-700">120363...@g.us</span>).
            Fetch available group IDs via <span className="font-mono text-zinc-700">GET /api/v1/apps/{slug}/groups</span>.
          </p>
        </div>

        <CodeCard
          title="Request"
          badge="POST"
          code={[
            `curl -X POST "${baseUrl}/api/v1/apps/${slug}/send-group" \\`,
            `  -H "Content-Type: application/json" \\`,
            `  -H "x-api-key: wa_live_YOUR_SECRET_KEY" \\`,
            `  -d '{"groupId": "120363042123456789@g.us", "message": "Deployment finished!"}'`,
          ].join('\n')}
          onCopied={onCopied}
        />
      </section>

      <section className="flex w-full min-w-0 flex-col gap-3 rounded-2xl border border-zinc-200/80 bg-white p-4 shadow-xs sm:p-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-700">
              POST
            </span>
            <h2 className="m-0 text-[15px] font-semibold text-zinc-900">Send Media &amp; Documents</h2>
          </div>
          <p className="mt-1 break-all font-mono text-[12px] text-zinc-600">
            /api/v1/apps/{slug}/send-media
          </p>
          <p className="mt-1 text-[13px] text-zinc-500">
            Sends an <span className="font-mono text-zinc-700">image</span>,{' '}
            <span className="font-mono text-zinc-700">video</span>,{' '}
            <span className="font-mono text-zinc-700">audio</span>, or{' '}
            <span className="font-mono text-zinc-700">document</span> (PDF, DOCX, etc.) via{' '}
            <span className="font-mono text-zinc-700">mediaUrl</span> or{' '}
            <span className="font-mono text-zinc-700">mediaBase64</span>. Works for both phone numbers and group JIDs.
          </p>
        </div>

        <CodeCard
          title="Request (Document via URL)"
          badge="POST"
          code={[
            `curl -X POST "${baseUrl}/api/v1/apps/${slug}/send-media" \\`,
            `  -H "Content-Type: application/json" \\`,
            `  -H "x-api-key: wa_live_YOUR_SECRET_KEY" \\`,
            `  -d '{"phone": "919876543210", "mediaType": "document", "mediaUrl": "https://example.com/invoice.pdf", "fileName": "invoice.pdf", "caption": "Your invoice is attached."}'`,
          ].join('\n')}
          onCopied={onCopied}
        />
      </section>

      <section className="w-full min-w-0 rounded-2xl border border-zinc-200/80 bg-white p-4 shadow-xs sm:p-5">
        <h2 className="m-0 text-[15px] font-semibold text-zinc-900">Other Endpoints</h2>
        <div className="mt-3 divide-y divide-zinc-100">
          <div className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between">
            <span className="break-all font-mono text-[12.5px] font-medium text-zinc-900">
              GET /api/v1/apps/{slug}/chats/:chatId/messages
            </span>
            <span className="text-[12.5px] text-zinc-500">
              Retrieve recent messages from a chat or group (<span className="font-mono">?limit=50</span>)
            </span>
          </div>
          <div className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between">
            <span className="break-all font-mono text-[12.5px] font-medium text-zinc-900">
              GET /api/v1/apps/{slug}/groups
            </span>
            <span className="text-[12.5px] text-zinc-500">
              List participating WhatsApp groups &amp; member counts
            </span>
          </div>
          <div className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between">
            <span className="break-all font-mono text-[12.5px] font-medium text-zinc-900">
              GET /api/v1/apps/{slug}/chats
            </span>
            <span className="text-[12.5px] text-zinc-500">
              List recent WhatsApp chats (<span className="font-mono">?type=groups|direct</span>)
            </span>
          </div>
          <div className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between">
            <span className="break-all font-mono text-[12.5px] font-medium text-zinc-900">
              POST /api/v1/send
            </span>
            <span className="text-[12.5px] text-zinc-500">
              Auto-detects app from <span className="font-mono">x-api-key</span>
            </span>
          </div>
          <div className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between">
            <span className="break-all font-mono text-[12.5px] font-medium text-zinc-900">
              POST /api/v1/send-bulk
            </span>
            <span className="text-[12.5px] text-zinc-500">
              Bulk send auto-detecting app from <span className="font-mono">x-api-key</span>
            </span>
          </div>
          <div className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between">
            <span className="break-all font-mono text-[12.5px] font-medium text-zinc-900">
              GET /health
            </span>
            <span className="text-[12.5px] text-zinc-500">
              Public health check for Render / uptime monitors
            </span>
          </div>
        </div>
      </section>

      <section className="w-full min-w-0 rounded-2xl border border-zinc-200/80 bg-white p-4 shadow-xs sm:p-5">
        <div className="flex items-center gap-2">
          <Lock className="size-4 text-emerald-600" aria-hidden="true" />
          <h2 className="m-0 text-[15px] font-semibold text-zinc-900">Status Codes</h2>
        </div>
        <div className="mt-3 divide-y divide-zinc-100">
          {statusCodes.map((row) => (
            <div key={row.code} className="flex items-start gap-3 py-2.5 text-[13px]">
              <span className="w-10 shrink-0 font-mono font-semibold text-zinc-900 tabular-nums">
                {row.code}
              </span>
              <span className="text-zinc-600">{row.meaning}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="flex w-full min-w-0 items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
        <ShieldAlert className="mt-0.5 size-5 shrink-0 text-amber-700" aria-hidden="true" />
        <div className="min-w-0 text-[13px] leading-relaxed text-amber-950">
          <p className="m-0 font-semibold">Keep your API key secret</p>
          <p className="mt-0.5 text-amber-900/90 text-pretty">
            Always call this API from your own backend server using environment variables (
            <span className="font-mono">WA_SMS_API_KEY</span>). Never put{' '}
            <span className="font-mono">wa_live_...</span> inside frontend JS, React apps, or
            public Android APKs.
          </p>
        </div>
      </section>
    </div>
  );
}
