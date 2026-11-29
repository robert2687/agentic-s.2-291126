import { forwardRef, useCallback, useImperativeHandle, useRef, useState } from 'react';
import { FileText, Paperclip, X } from 'lucide-react';
import { processFiles, type Attachment } from '../lib/attachments';

interface Props {
  items: Attachment[];
  onChange: (items: Attachment[]) => void;
}

export interface AttachmentBarHandle {
  addFiles: (files: File[]) => Promise<void>;
}

/** Attach button + drop zone + chips. Call `ref.current?.addFiles` from your textarea's onPaste too. */
export const AttachmentBar = forwardRef<AttachmentBarHandle, Props>(function AttachmentBar(
  { items, onChange },
  ref
) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);

  const addFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      const { added, errors: nextErrors } = await processFiles(files, items);
      setErrors(nextErrors);
      if (added.length > 0) {
        onChange([...items, ...added]);
      }
    },
    [items, onChange]
  );

  useImperativeHandle(ref, () => ({ addFiles }), [addFiles]);

  return (
    <div
      onDragOver={(e) => {
        if (Array.from(e.dataTransfer.types).includes('Files')) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        void addFiles(Array.from(e.dataTransfer.files));
      }}
      className={`rounded-lg border border-dashed p-2.5 text-sm transition-colors ${
        dragging
          ? 'border-blue-500 bg-blue-500/10'
          : 'border-slate-300 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950/40'
      }`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
        >
          <Paperclip size={14} /> Attach images or files
        </button>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="image/*,.txt,.md,.json,.csv,.js,.jsx,.ts,.tsx,.css,.html,.svg,.yaml,.yml"
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            void addFiles(files);
          }}
        />
        {items.length === 0 && (
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Drop files here, or paste a screenshot (Ctrl/Cmd+V).
          </span>
        )}
      </div>

      {items.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {items.map((a) => (
            <div
              key={a.id}
              className="flex items-center gap-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs text-slate-700 dark:text-slate-200"
            >
              {a.kind === 'image' && a.previewUrl ? (
                <img
                  src={a.previewUrl}
                  alt={a.name}
                  className="h-6 w-6 rounded object-cover border border-slate-200 dark:border-slate-700"
                />
              ) : (
                <FileText size={14} className="text-blue-500 dark:text-blue-400 shrink-0" />
              )}
              <span className="max-w-[160px] truncate font-mono text-[11px]">{a.name}</span>
              {a.kind === 'image' && a.assetBytes && (
                <button
                  type="button"
                  onClick={() =>
                    onChange(
                      items.map((x) =>
                        x.id === a.id ? { ...x, saveAsAsset: !x.saveAsAsset } : x
                      )
                    )
                  }
                  title="Include original image at public/assets/ for <img src=&quot;/assets/...&quot; />"
                  className={`rounded px-1.5 py-0.5 text-[10px] font-medium border transition-colors cursor-pointer ${
                    a.saveAsAsset
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/40'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {a.saveAsAsset ? 'Asset ✓' : '+ Asset'}
                </button>
              )}
              <button
                type="button"
                aria-label={`Remove ${a.name}`}
                onClick={() => onChange(items.filter((x) => x.id !== a.id))}
                className="p-0.5 rounded text-slate-400 hover:text-rose-500 dark:hover:text-rose-400 cursor-pointer"
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      )}

      {errors.length > 0 && (
        <div className="mt-2 flex items-center justify-between gap-2 rounded bg-rose-500/10 border border-rose-500/30 px-2.5 py-1.5 text-xs text-rose-600 dark:text-rose-300">
          <span>{errors.join(' · ')}</span>
          <button
            type="button"
            onClick={() => setErrors([])}
            className="text-rose-600 dark:text-rose-300 hover:underline shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
});
