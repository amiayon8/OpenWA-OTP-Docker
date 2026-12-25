import { Fragment, type ReactNode } from 'react';
import { CheckCheck, FileText, Film, Image as ImageIcon, Music } from 'lucide-react';
import { mergeTemplate } from '../lib/utils';
import type { MediaType } from '../types';

interface WhatsAppPreviewProps {
  template: string;
  appName: string;
  sampleMessage?: string;
  variables?: Record<string, string>;
  raw?: boolean;
  media?: {
    type: MediaType;
    label: string;
  } | null;
}

function renderFormattedLine(line: string, lineKey: number): ReactNode {
  const regex = /(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~|`[^`\n]+`)/g;
  const parts = line.split(regex);
  return parts.map((part, i) => {
    const key = `${lineKey}-${i}`;
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <strong key={key} className="font-bold text-zinc-950">
          {part.slice(1, -1)}
        </strong>
      );
    }
    if (part.startsWith('_') && part.endsWith('_') && part.length > 2) {
      return (
        <em key={key} className="italic">
          {part.slice(1, -1)}
        </em>
      );
    }
    if (part.startsWith('~') && part.endsWith('~') && part.length > 2) {
      return (
        <del key={key} className="line-through">
          {part.slice(1, -1)}
        </del>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={key} className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-[12.5px] text-zinc-800">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <Fragment key={key}>{part}</Fragment>;
  });
}

function MediaAttachmentBadge({ type, label }: { type: MediaType; label: string }) {
  const Icon =
    type === 'image'
      ? ImageIcon
      : type === 'video'
        ? Film
        : type === 'audio'
          ? Music
          : FileText;

  return (
    <div className="mb-2 flex items-center gap-2 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-2 text-[12.5px] text-zinc-800">
      <Icon className="size-4 shrink-0 text-emerald-600" aria-hidden="true" />
      <span className="truncate font-medium">{label || type.toUpperCase()}</span>
    </div>
  );
}

export function WhatsAppPreview(props: WhatsAppPreviewProps) {
  const merged = mergeTemplate(props);
  const lines = merged ? merged.split('\n') : [''];

  return (
    <div className="w-full min-w-0 overflow-hidden rounded-xl border border-zinc-200 bg-[#ebe6de] p-3.5 sm:p-5">
      <div className="min-w-0 max-w-[94%] rounded-xl rounded-tl-xs bg-white px-3.5 py-2.5 shadow-sm">
        {props.media && <MediaAttachmentBadge type={props.media.type} label={props.media.label} />}
        <div className="text-[14px] leading-[1.45] text-[#111b21] break-words">
          {merged ? (
            lines.map((line, idx) =>
              line === '' ? (
                <div key={idx} className="h-2.5" aria-hidden="true" />
              ) : (
                <p key={idx} className="m-0">
                  {renderFormattedLine(line, idx)}
                </p>
              )
            )
          ) : props.media ? null : (
            <p className="m-0 italic text-zinc-400">Type a message to preview…</p>
          )}
        </div>
        <div className="mt-1.5 flex items-center justify-end gap-1 text-[10.5px] text-zinc-500 tabular-nums">
          <span>10:42 PM</span>
          <CheckCheck className="size-3.5 text-sky-600" aria-hidden="true" />
        </div>
      </div>
    </div>
  );
}
