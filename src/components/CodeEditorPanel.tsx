import React, { useEffect, useMemo, useRef, useState } from 'react';
import Editor, { DiffEditor, loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import editorWorker from 'monaco-editor/editor/editor.worker?worker';
import cssWorker from 'monaco-editor/language/css/css.worker?worker';
import htmlWorker from 'monaco-editor/language/html/html.worker?worker';
import jsonWorker from 'monaco-editor/language/json/json.worker?worker';
import tsWorker from 'monaco-editor/language/typescript/ts.worker?worker';
import {
  Check,
  Clock,
  Copy,
  Eye,
  FileCode2,
  FilePlus2,
  GitCompare,
  History,
  ImagePlus,
  RotateCcw,
  X,
} from 'lucide-react';
import type { ProjectFile } from '../../shared/types';
import { cn, formatRelativeTime } from '../lib/utils';
import { useLayoutStore as useWorkbenchPanelStore } from '../store/layoutStore';
import { useLayoutStore } from '../store/useLayoutStore';
import { useStudioStore } from '../store/useStudioStore';

// Bundle Monaco locally so Cross-Origin-Embedder-Policy: require-corp never blocks CDN workers
if (typeof self !== 'undefined') {
  (
    self as unknown as {
      MonacoEnvironment?: { getWorker: (_: unknown, label: string) => Worker };
    }
  ).MonacoEnvironment = {
    getWorker(_: unknown, label: string) {
      if (label === 'json') return new jsonWorker();
      if (label === 'css' || label === 'scss' || label === 'less') return new cssWorker();
      if (label === 'html') return new htmlWorker();
      if (label === 'typescript' || label === 'javascript') return new tsWorker();
      return new editorWorker();
    },
  };
}
loader.config({ monaco });

function detectMonacoLanguage(filePath: string): string {
  if (filePath.endsWith('.tsx') || filePath.endsWith('.ts')) return 'typescript';
  if (filePath.endsWith('.jsx') || filePath.endsWith('.js')) return 'javascript';
  if (filePath.endsWith('.css')) return 'css';
  if (filePath.endsWith('.html')) return 'html';
  if (filePath.endsWith('.json')) return 'json';
  return 'plaintext';
}

export function CodeEditorPanel({ files }: { files: ProjectFile[] }) {
  const updateActiveFile = useStudioStore((s) => s.updateActiveFile);
  const addProjectAssets = useStudioStore((s) => s.addProjectAssets);
  const restoreFileSnapshot = useStudioStore((s) => s.restoreFileSnapshot);
  const projects = useStudioStore((s) => s.projects);
  const activeProjectId = useStudioStore((s) => s.activeProjectId);
  const theme = useStudioStore((s) => s.theme);

  const assetInputRef = useRef<HTMLInputElement>(null);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  const selectedFilePath = useLayoutStore((s) => s.selectedFilePath);
  const setSelectedFilePath = useLayoutStore((s) => s.setSelectedFilePath);
  const inspectedVersionId = useLayoutStore((s) => s.inspectedVersionId);
  const setInspectedVersionId = useLayoutStore((s) => s.setInspectedVersionId);
  const versionViewMode = useLayoutStore((s) => s.versionViewMode);
  const setVersionViewMode = useLayoutStore((s) => s.setVersionViewMode);
  const setSidebarTab = useLayoutStore((s) => s.setSidebarTab);
  const setOpenPanel = useWorkbenchPanelStore((s) => s.setOpen);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null,
    [projects, activeProjectId]
  );

  const inspectedVersion = useMemo(
    () =>
      inspectedVersionId
        ? (activeProject?.versions ?? []).find((v) => v.id === inspectedVersionId) ?? null
        : null,
    [activeProject, inspectedVersionId]
  );

  const fallbackPath =
    files.find((f) => f.path === 'src/App.tsx')?.path ??
    files.find((f) => f.path === 'src/App.jsx')?.path ??
    files[0]?.path ??
    '';

  const existsInLiveOrSnapshot =
    files.some((f) => f.path === selectedFilePath) ||
    Boolean(inspectedVersion?.files.some((f) => f.path === selectedFilePath));

  const selectedPath = existsInLiveOrSnapshot ? selectedFilePath : fallbackPath;

  useEffect(() => {
    if (fallbackPath && !existsInLiveOrSnapshot) {
      setSelectedFilePath(fallbackPath);
    }
  }, [fallbackPath, existsInLiveOrSnapshot, setSelectedFilePath]);

  const activeFile = files.find((f) => f.path === selectedPath);
  const historicalFile = inspectedVersion?.files.find((f) => f.path === selectedPath);
  const matchesCurrent =
    Boolean(historicalFile && activeFile && historicalFile.content === activeFile.content);

  const handleAddFile = () => {
    const candidate = `src/Module${files.length + 1}.tsx`;
    updateActiveFile(
      candidate,
      `import React from 'react';\n\nexport function Component() {\n  return <div className="p-4 text-sm">New module</div>;\n}\n`
    );
    setInspectedVersionId(null);
    setSelectedFilePath(candidate);
  };

  const handleOpenFileHistory = (path: string) => {
    setSelectedFilePath(path);
    setSidebarTab('history');
    setOpenPanel('sidebar', true);
  };

  const handleRevertInspected = () => {
    if (!inspectedVersion || !historicalFile) return;
    restoreFileSnapshot(inspectedVersion.id, selectedPath);
    setInspectedVersionId(null);
  };

  return (
    <div className="flex-1 flex min-h-0 bg-slate-950">
      {/* File Explorer */}
      <div className="w-48 lg:w-52 border-r border-slate-800 bg-slate-900/70 flex flex-col shrink-0">
        <div className="h-9 px-3 flex items-center justify-between border-b border-slate-800 text-xs font-medium text-slate-300">
          <span>Files</span>
          <div className="flex items-center gap-1">
            <input
              ref={assetInputRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => {
                const list = e.target.files;
                if (list?.length) {
                  void addProjectAssets(list).then((added) => {
                    if (added[0]) {
                      setInspectedVersionId(null);
                      setSelectedFilePath(added[0]);
                    }
                  });
                }
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => handleOpenFileHistory(selectedPath)}
              title="Open file version history sidebar"
              className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
            >
              <History className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => assetInputRef.current?.click()}
              title="Upload image asset to public/assets/"
              className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
            >
              <ImagePlus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleAddFile}
              title="New file"
              className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
          {files.map((file) => {
            const active = file.path === selectedPath;
            return (
              <div
                key={file.path}
                className={cn(
                  'group flex items-center rounded border',
                  active
                    ? 'bg-blue-600/20 text-blue-300 border-blue-500/30'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60 border-transparent'
                )}
              >
                <button
                  type="button"
                  onClick={() => {
                    setSelectedFilePath(file.path);
                    setInspectedVersionId(null);
                  }}
                  className="flex-1 min-w-0 px-2.5 py-1.5 text-left text-xs font-mono flex items-center gap-2 truncate cursor-pointer"
                >
                  <FileCode2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{file.path}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleOpenFileHistory(file.path)}
                  title={`Version history for ${file.path}`}
                  className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 mr-1 rounded hover:bg-slate-700/70 text-slate-400 hover:text-white cursor-pointer shrink-0 transition-opacity"
                >
                  <History className="w-3 h-3" />
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Monaco Editor / Historical Diff Inspection */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col">
        {inspectedVersion ? (
          <>
            <div className="h-9 px-3 flex items-center justify-between gap-2 bg-blue-950/30 border-b border-blue-500/30 text-xs shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <History className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                <span className="font-medium text-blue-200 truncate">
                  {inspectedVersion.label}
                </span>
                <span className="hidden md:inline-flex items-center gap-1 text-[11px] text-slate-400 shrink-0 tabular-nums">
                  <Clock className="w-3 h-3" />
                  {formatRelativeTime(inspectedVersion.timestamp)} · {inspectedVersion.authorAgent}
                </span>
                <span className="hidden lg:inline font-mono text-[11px] text-slate-400 truncate">
                  {selectedPath}
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <div className="inline-flex items-center rounded bg-slate-950 border border-slate-800 p-0.5">
                  <button
                    type="button"
                    onClick={() => setVersionViewMode('diff')}
                    className={cn(
                      'inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer',
                      versionViewMode === 'diff'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    )}
                  >
                    <GitCompare className="w-3 h-3" />
                    Diff
                  </button>
                  <button
                    type="button"
                    onClick={() => setVersionViewMode('snapshot')}
                    className={cn(
                      'inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer',
                      versionViewMode === 'snapshot'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    )}
                  >
                    <Eye className="w-3 h-3" />
                    Snapshot
                  </button>
                </div>

                {historicalFile && !matchesCurrent ? (
                  <button
                    type="button"
                    onClick={handleRevertInspected}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-medium cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Revert File
                  </button>
                ) : historicalFile ? (
                  <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[11px]">
                    Matches Live
                  </span>
                ) : null}

                <button
                  type="button"
                  onClick={() => setInspectedVersionId(null)}
                  title="Return to live editor"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 hover:text-white text-[11px] cursor-pointer"
                >
                  <X className="w-3 h-3" />
                  Live
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0">
              {!historicalFile ? (
                <div className="h-full flex flex-col items-center justify-center gap-3 p-6 text-center text-xs text-slate-400">
                  <p>
                    <span className="font-mono text-slate-200">{selectedPath}</span> did not exist in{' '}
                    <span className="text-slate-200 font-medium">{inspectedVersion.label}</span>.
                  </p>
                  <button
                    type="button"
                    onClick={() => setInspectedVersionId(null)}
                    className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                  >
                    Back to Live Editor
                  </button>
                </div>
              ) : versionViewMode === 'diff' ? (
                <DiffEditor
                  key={`diff:${inspectedVersion.id}:${selectedPath}`}
                  height="100%"
                  original={historicalFile.content}
                  modified={activeFile?.content ?? ''}
                  language={detectMonacoLanguage(selectedPath)}
                  originalModelPath={`history://${inspectedVersion.id}/${selectedPath}`}
                  modifiedModelPath={`live://${inspectedVersion.id}/${selectedPath}`}
                  keepCurrentOriginalModel={true}
                  keepCurrentModifiedModel={true}
                  theme={theme === 'dark' ? 'vs-dark' : 'light'}
                  options={{
                    readOnly: true,
                    renderSideBySide: true,
                    minimap: { enabled: false },
                    fontSize: 13,
                    fontFamily: "'JetBrains Mono', ui-monospace, monospace",
                    scrollBeyondLastLine: false,
                    automaticLayout: true,
                    wordWrap: 'on',
                  }}
                />
              ) : (
                <Editor
                  key={`snapshot:${inspectedVersion.id}:${selectedPath}`}
                  height="100%"
                  path={`snapshot://${inspectedVersion.id}/${selectedPath}`}
                  language={detectMonacoLanguage(selectedPath)}
                  value={historicalFile.content}
                  keepCurrentModel={true}
                  theme={theme === 'dark' ? 'vs-dark' : 'light'}
                  options={{
                    readOnly: true,
                    minimap: { enabled: false },
                    fontSize: 13,
                    fontFamily: "'JetBrains Mono', ui-monospace, monospace",
                    lineNumbers: 'on',
                    scrollBeyondLastLine: false,
                    automaticLayout: true,
                    tabSize: 2,
                    wordWrap: 'on',
                  }}
                />
              )}
            </div>
          </>
        ) : activeFile ? (
          activeFile.language === 'binary' || activeFile.content.startsWith('data:image/') ? (
            <div className="h-full flex flex-col items-center justify-center gap-4 p-8 text-center bg-slate-950">
              {activeFile.content.startsWith('data:image/') && (
                <img
                  src={activeFile.content}
                  alt={activeFile.path}
                  className="max-h-72 max-w-full rounded border border-slate-800 bg-slate-900/60 p-2 object-contain"
                />
              )}
              <div className="space-y-2">
                <div className="font-mono text-xs text-slate-200">{activeFile.path}</div>
                {activeFile.path.startsWith('public/') && (
                  <div className="flex items-center justify-center gap-2">
                    <code className="rounded bg-slate-900 border border-slate-800 px-2 py-1 text-[11px] font-mono text-emerald-300">
                      {`<img src="/${activeFile.path.slice('public/'.length)}" />`}
                    </code>
                    <button
                      type="button"
                      onClick={() => {
                        const snippet = `<img src="/${activeFile.path.slice('public/'.length)}" alt="" />`;
                        void navigator.clipboard?.writeText(snippet);
                        setCopiedPath(activeFile.path);
                        setTimeout(() => setCopiedPath(null), 1500);
                      }}
                      className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 hover:bg-slate-700 px-2 py-1 text-[11px] text-slate-200 cursor-pointer"
                    >
                      {copiedPath === activeFile.path ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-400" /> Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" /> Copy tag
                        </>
                      )}
                    </button>
                  </div>
                )}
                <div className="text-[11px] text-slate-500">
                  Binary asset (mounted as raw bytes in WebContainer and resolved in sandboxed preview)
                </div>
              </div>
            </div>
          ) : (
            <Editor
              height="100%"
              path={activeFile.path}
              language={detectMonacoLanguage(activeFile.path)}
              value={activeFile.content}
              theme={theme === 'dark' ? 'vs-dark' : 'light'}
              onChange={(val) => {
                if (typeof val === 'string') {
                  updateActiveFile(activeFile.path, val);
                }
              }}
              options={{
                minimap: { enabled: false },
                fontSize: 13,
                fontFamily: "'JetBrains Mono', ui-monospace, monospace",
                lineNumbers: 'on',
                scrollBeyondLastLine: false,
                automaticLayout: true,
                tabSize: 2,
                wordWrap: 'on',
              }}
            />
          )
        ) : (
          <div className="h-full flex items-center justify-center text-xs text-slate-500">
            Select a file to inspect or edit source code.
          </div>
        )}
      </div>
    </div>
  );
}
