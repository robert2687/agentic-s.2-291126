import React from 'react';
import {
  Clock,
  Compass,
  FileCode2,
  FilePlus2,
  FolderTree,
  History,
  RotateCcw,
} from 'lucide-react';
import type { NavSection, ProjectState } from '../../shared/types';
import { cn, formatRelativeTime } from '../lib/utils';
import { useLayoutStore } from '../store/useLayoutStore';
import { useStudioStore } from '../store/useStudioStore';
import { PanelHeader } from './PanelHeader';

const QUICK_NAV: Array<{ id: NavSection; label: string }> = [
  { id: 'home', label: 'Home' },
  { id: 'projects', label: 'Projects' },
  { id: 'templates', label: 'Templates' },
  { id: 'knowledge', label: 'Knowledge Base' },
  { id: 'agents', label: 'Agents' },
  { id: 'settings', label: 'Settings' },
];

export function PrimarySidebarPanel({
  project,
  isMaximized,
  onMinimize,
  onToggleMaximize,
  onClose,
}: {
  project: ProjectState;
  isMaximized: boolean;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onClose: () => void;
}) {
  const sidebarTab = useLayoutStore((s) => s.sidebarTab);
  const setSidebarTab = useLayoutStore((s) => s.setSidebarTab);
  const selectedFilePath = useLayoutStore((s) => s.selectedFilePath);
  const setSelectedFilePath = useLayoutStore((s) => s.setSelectedFilePath);
  const setCenterTab = useLayoutStore((s) => s.setCenterTab);
  const setFocusedPanel = useLayoutStore((s) => s.setFocusedPanel);

  const updateActiveFile = useStudioStore((s) => s.updateActiveFile);
  const setActiveNav = useStudioStore((s) => s.setActiveNav);
  const restoreSnapshot = useStudioStore((s) => s.restoreSnapshot);
  const createSnapshot = useStudioStore((s) => s.createSnapshot);

  const handleOpenFile = (path: string) => {
    setSelectedFilePath(path);
    setCenterTab('code');
  };

  const handleNewFile = () => {
    const candidate = `src/Module${project.files.length + 1}.tsx`;
    updateActiveFile(
      candidate,
      `import React from 'react';\n\nexport function Module${project.files.length + 1}() {\n  return <div className="p-4 text-sm text-slate-200">New component</div>;\n}\n`
    );
    handleOpenFile(candidate);
  };

  const versions = project.versions ?? [];

  return (
    <div
      className="h-full flex flex-col bg-slate-900/80 text-slate-200 min-w-0"
      onMouseDown={() => setFocusedPanel('sidebar')}
    >
      <PanelHeader
        title="Explorer"
        shortcutHint="Cmd/Ctrl+B"
        isMaximized={isMaximized}
        onMinimize={onMinimize}
        onToggleMaximize={onToggleMaximize}
        onClose={onClose}
        leftSlot={
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setSidebarTab('explorer')}
              title="File Explorer"
              className={cn(
                'px-2 py-1 rounded text-[11px] font-medium cursor-pointer flex items-center gap-1',
                sidebarTab === 'explorer'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              )}
            >
              <FolderTree className="w-3 h-3" />
              Files
            </button>
            <button
              type="button"
              onClick={() => setSidebarTab('navigation')}
              title="Workspace Navigation"
              className={cn(
                'px-2 py-1 rounded text-[11px] font-medium cursor-pointer flex items-center gap-1',
                sidebarTab === 'navigation'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              )}
            >
              <Compass className="w-3 h-3" />
              Nav
            </button>
            <button
              type="button"
              onClick={() => setSidebarTab('history')}
              title="Version History"
              className={cn(
                'px-2 py-1 rounded text-[11px] font-medium cursor-pointer flex items-center gap-1',
                sidebarTab === 'history'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              )}
            >
              <History className="w-3 h-3" />
              History
            </button>
          </div>
        }
      />

      <div className="flex-1 overflow-y-auto p-2 space-y-2">
        {sidebarTab === 'explorer' && (
          <>
            <div className="flex items-center justify-between px-1.5 py-1 text-[11px] text-slate-400">
              <span className="font-medium truncate">{project.name}</span>
              <button
                type="button"
                onClick={handleNewFile}
                title="Create new file"
                aria-label="Create new file"
                className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="space-y-0.5">
              {project.files.map((file) => {
                const active = file.path === selectedFilePath;
                return (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() => handleOpenFile(file.path)}
                    className={cn(
                      'w-full px-2 py-1.5 rounded text-left text-xs font-mono flex items-center gap-2 truncate cursor-pointer',
                      active
                        ? 'bg-blue-600/20 text-blue-300 border border-blue-500/30'
                        : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60 border border-transparent'
                    )}
                  >
                    <FileCode2 className="w-3.5 h-3.5 shrink-0 text-slate-500" />
                    <span className="truncate">{file.path}</span>
                  </button>
                );
              })}
            </div>
          </>
        )}

        {sidebarTab === 'navigation' && (
          <div className="space-y-1">
            <div className="px-2 py-1 text-[11px] font-medium text-slate-400">
              Workspace Screens
            </div>
            {QUICK_NAV.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveNav(item.id)}
                className="w-full px-2.5 py-1.5 rounded text-left text-xs text-slate-300 hover:text-white hover:bg-slate-800/70 cursor-pointer"
              >
                {item.label}
              </button>
            ))}
            <div className="mt-4 pt-3 border-t border-slate-800 px-2 space-y-1 text-[11px] text-slate-400">
              <div className="font-medium text-slate-200">Active Stack</div>
              <div>{project.stack.join(' · ')}</div>
              <div className="font-mono text-slate-500 truncate">{project.model}</div>
            </div>
          </div>
        )}

        {sidebarTab === 'history' && (
          <div className="space-y-2">
            <div className="flex items-center justify-between px-1.5">
              <span className="text-[11px] font-medium text-slate-400">Snapshots</span>
              <button
                type="button"
                onClick={() => createSnapshot()}
                className="text-[11px] text-blue-400 hover:text-blue-300 cursor-pointer"
              >
                + Checkpoint
              </button>
            </div>
            {versions.length === 0 ? (
              <p className="text-xs text-slate-500 px-1.5">No snapshots recorded yet.</p>
            ) : (
              <div className="space-y-1.5">
                {versions.map((ver) => (
                  <div
                    key={ver.id}
                    className="rounded bg-slate-950 border border-slate-800 p-2 space-y-1.5"
                  >
                    <div className="text-xs font-medium text-slate-200 truncate">{ver.label}</div>
                    <div className="flex items-center justify-between text-[10px] text-slate-500 tabular-nums">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {formatRelativeTime(ver.timestamp)}
                      </span>
                      <span>{ver.filesCount} files</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => restoreSnapshot(ver.id)}
                      className="inline-flex items-center gap-1 text-[11px] text-blue-400 hover:text-blue-300 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Restore
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
