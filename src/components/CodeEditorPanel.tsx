import React, { useEffect } from 'react';
import Editor, { loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import editorWorker from 'monaco-editor/editor/editor.worker?worker';
import cssWorker from 'monaco-editor/language/css/css.worker?worker';
import htmlWorker from 'monaco-editor/language/html/html.worker?worker';
import jsonWorker from 'monaco-editor/language/json/json.worker?worker';
import tsWorker from 'monaco-editor/language/typescript/ts.worker?worker';
import { FileCode2, FilePlus2 } from 'lucide-react';
import type { ProjectFile } from '../../shared/types';
import { cn } from '../lib/utils';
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
  const theme = useStudioStore((s) => s.theme);
  const selectedFilePath = useLayoutStore((s) => s.selectedFilePath);
  const setSelectedFilePath = useLayoutStore((s) => s.setSelectedFilePath);

  const fallbackPath = files.find((f) => f.path === 'src/App.tsx')?.path ?? files[0]?.path ?? '';
  const selectedPath = files.some((f) => f.path === selectedFilePath)
    ? selectedFilePath
    : fallbackPath;

  useEffect(() => {
    if (fallbackPath && !files.some((f) => f.path === selectedFilePath)) {
      setSelectedFilePath(fallbackPath);
    }
  }, [files, selectedFilePath, fallbackPath, setSelectedFilePath]);

  const activeFile = files.find((f) => f.path === selectedPath);

  const handleAddFile = () => {
    const candidate = `src/Module${files.length + 1}.tsx`;
    updateActiveFile(
      candidate,
      `import React from 'react';\n\nexport function Component() {\n  return <div className="p-4 text-sm">New module</div>;\n}\n`
    );
    setSelectedFilePath(candidate);
  };

  return (
    <div className="flex-1 flex min-h-0 bg-slate-950">
      {/* File Explorer */}
      <div className="w-48 lg:w-52 border-r border-slate-800 bg-slate-900/70 flex flex-col shrink-0">
        <div className="h-9 px-3 flex items-center justify-between border-b border-slate-800 text-xs font-medium text-slate-300">
          <span>Files</span>
          <button
            type="button"
            onClick={handleAddFile}
            title="New file"
            className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
          >
            <FilePlus2 className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
          {files.map((file) => {
            const active = file.path === selectedPath;
            return (
              <button
                key={file.path}
                type="button"
                onClick={() => setSelectedFilePath(file.path)}
                className={cn(
                  'w-full px-2.5 py-1.5 rounded text-left text-xs font-mono flex items-center gap-2 truncate cursor-pointer',
                  active
                    ? 'bg-blue-600/20 text-blue-300 border border-blue-500/30'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60 border border-transparent'
                )}
              >
                <FileCode2 className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{file.path}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Monaco Editor */}
      <div className="flex-1 min-w-0 min-h-0">
        {activeFile ? (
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
        ) : (
          <div className="h-full flex items-center justify-center text-xs text-slate-500">
            Select a file to inspect or edit source code.
          </div>
        )}
      </div>
    </div>
  );
}
