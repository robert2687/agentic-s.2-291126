import { useRef } from 'react';
import { Download, Upload } from 'lucide-react';
import { exportZip, importFolder, importZip } from '../lib/projectIO';
import type { ProjectFiles } from '../services/webcontainer';

interface Props {
  files: ProjectFiles;
  projectName: string;
  onImport: (files: ProjectFiles, meta?: { name?: string; source?: string }) => void;
  onError: (message: string) => void;
  showExport?: boolean;
  disabled?: boolean;
}

export function ProjectToolbar({
  files,
  projectName,
  onImport,
  onError,
  showExport = true,
  disabled = false,
}: Props) {
  const zipInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const btn =
    'flex items-center gap-1.5 rounded border border-slate-200 dark:border-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap';

  const run = async (job: () => Promise<ProjectFiles>, meta?: { name?: string; source?: string }) => {
    try {
      onImport(await job(), meta);
    } catch (e) {
      onError((e as Error).message);
    }
  };

  return (
    <div className="flex items-center gap-1.5 shrink-0">
      {showExport && (
        <button
          type="button"
          className={btn}
          disabled={disabled || Object.keys(files).length === 0}
          onClick={() => exportZip(files, projectName)}
          title="Download ready-to-run project ZIP"
        >
          <Download size={14} /> Export ZIP
        </button>
      )}
      <button
        type="button"
        className={btn}
        disabled={disabled}
        onClick={() => zipInput.current?.click()}
      >
        <Upload size={14} /> Import ZIP
      </button>
      <button
        type="button"
        className={btn}
        disabled={disabled}
        onClick={() => folderInput.current?.click()}
      >
        <Upload size={14} /> Import folder
      </button>

      <input
        ref={zipInput}
        type="file"
        accept=".zip,application/zip"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) {
            void run(() => importZip(f), {
              name: f.name.replace(/\.zip$/i, ''),
              source: 'ZIP Archive',
            });
          }
          e.target.value = '';
        }}
      />
      {/* webkitdirectory is non-standard, so it needs the spread to satisfy TypeScript */}
      <input
        ref={folderInput}
        type="file"
        hidden
        multiple
        {...({ webkitdirectory: '' } as Record<string, string>)}
        onChange={(e) => {
          const list = e.target.files;
          if (list?.length) {
            const firstRel =
              (list[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
            const folderName = firstRel.split('/')[0] || 'Imported Folder';
            void run(() => importFolder(list), {
              name: folderName,
              source: 'Local Folder',
            });
          }
          e.target.value = '';
        }}
      />
    </div>
  );
}
