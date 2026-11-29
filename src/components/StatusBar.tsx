import React from 'react';
import {
  Activity,
  Bot,
  Coins,
  Maximize,
  PanelBottom,
  PanelLeft,
  ShieldAlert,
  Sparkles,
  Terminal,
} from 'lucide-react';
import type { ProjectState } from '../../shared/types';
import { cn } from '../lib/utils';
import { useLayoutStore } from '../store/layoutStore';
import { useLayoutStore as useWorkbenchUiStore } from '../store/useLayoutStore';
import { useStudioStore } from '../store/useStudioStore';

interface StatusBarProps {
  project: ProjectState;
  onToggleSidebar: () => void;
  onToggleAgentStream: () => void;
  onToggleBottomPanel: () => void;
  onToggleZenMode: () => void;
}

export function StatusBar({
  project,
  onToggleSidebar,
  onToggleAgentStream,
  onToggleBottomPanel,
  onToggleZenMode,
}: StatusBarProps) {
  const isPipelineRunning = useStudioStore((s) => s.isPipelineRunning);
  const currentAgent = useStudioStore((s) => s.currentAgent);

  const open = useLayoutStore((s) => s.open);
  const zenMode = useLayoutStore((s) => s.zen);
  const sidebar = open.sidebar;
  const agentStream = open.agentStream;
  const bottomPanel = open.bottom;
  const setShortcutsModalOpen = useWorkbenchUiStore((s) => s.setShortcutsModalOpen);

  if (zenMode) return null;

  const usage = project.usage ?? {
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    estimatedCostUsd: 0,
  };

  const runLabel = isPipelineRunning
    ? 'Building'
    : project.status === 'Error'
      ? 'Error'
      : 'Running';

  return (
    <footer
      aria-label="Workbench Status Bar"
      className="h-6 px-2.5 flex items-center justify-between gap-3 bg-slate-900 border-t border-slate-800 text-[11px] text-slate-300 select-none shrink-0 z-20"
    >
      {/* Left: Run status, current agent, token & cost, Patcher attempts */}
      <div className="flex items-center gap-3 min-w-0 overflow-x-auto">
        <div
          className={cn(
            'inline-flex items-center gap-1.5 font-medium whitespace-nowrap shrink-0',
            isPipelineRunning
              ? 'text-amber-400'
              : project.status === 'Error'
                ? 'text-rose-400'
                : 'text-emerald-400'
          )}
        >
          <Activity className="w-3 h-3" />
          <span>{runLabel}</span>
        </div>

        <span className="text-slate-700" aria-hidden="true">
          |
        </span>

        <div className="inline-flex items-center gap-1.5 text-slate-300 whitespace-nowrap shrink-0">
          <Bot className="w-3 h-3 text-blue-400" />
          <span>Agent: {currentAgent ?? 'Idle'}</span>
        </div>

        <span className="text-slate-700 hidden sm:inline" aria-hidden="true">
          |
        </span>

        <div
          className="hidden sm:inline-flex items-center gap-1.5 text-slate-400 font-mono tabular-nums whitespace-nowrap shrink-0"
          title={`Input: ${usage.inputTokens.toLocaleString()} · Output: ${usage.outputTokens.toLocaleString()}`}
        >
          <Coins className="w-3 h-3 text-slate-500" />
          <span>
            {usage.totalTokens.toLocaleString()} tok · ${usage.estimatedCostUsd.toFixed(4)}
          </span>
        </div>

        <span className="text-slate-700 hidden md:inline" aria-hidden="true">
          |
        </span>

        <div
          className={cn(
            'hidden md:inline-flex items-center gap-1 font-mono tabular-nums whitespace-nowrap shrink-0',
            project.retryCount >= 3 ? 'text-rose-400' : 'text-slate-400'
          )}
        >
          <ShieldAlert className="w-3 h-3" />
          <span>Patcher {project.retryCount}/3</span>
        </div>
      </div>

      {/* Right: Panel toggles with aria-expanded, aria-controls & shortcut tooltips */}
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-expanded={sidebar}
          aria-controls="workbench-panel-sidebar"
          title="Toggle Primary Sidebar (Cmd/Ctrl+B)"
          className={cn(
            'h-5 px-1.5 rounded inline-flex items-center gap-1 text-[11px] whitespace-nowrap cursor-pointer transition-colors',
            sidebar
              ? 'bg-blue-600/20 text-blue-300'
              : 'text-slate-400 hover:text-white hover:bg-slate-800'
          )}
        >
          <PanelLeft className="w-3 h-3" />
          <span className="hidden lg:inline">Sidebar</span>
        </button>

        <button
          type="button"
          onClick={onToggleAgentStream}
          aria-expanded={agentStream}
          aria-controls="workbench-panel-agent-stream"
          title="Toggle Agent Stream (Cmd/Ctrl+Shift+A)"
          className={cn(
            'h-5 px-1.5 rounded inline-flex items-center gap-1 text-[11px] whitespace-nowrap cursor-pointer transition-colors',
            agentStream
              ? 'bg-blue-600/20 text-blue-300'
              : 'text-slate-400 hover:text-white hover:bg-slate-800'
          )}
        >
          <Sparkles className="w-3 h-3" />
          <span className="hidden lg:inline">Stream</span>
        </button>

        <button
          type="button"
          onClick={onToggleBottomPanel}
          aria-expanded={bottomPanel}
          aria-controls="workbench-panel-bottom"
          title="Toggle Bottom Panel / Terminal (Cmd/Ctrl+J)"
          className={cn(
            'h-5 px-1.5 rounded inline-flex items-center gap-1 text-[11px] whitespace-nowrap cursor-pointer transition-colors',
            bottomPanel
              ? 'bg-blue-600/20 text-blue-300'
              : 'text-slate-400 hover:text-white hover:bg-slate-800'
          )}
        >
          <PanelBottom className="w-3 h-3" />
          <span className="hidden lg:inline">Terminal</span>
        </button>

        <button
          type="button"
          onClick={onToggleZenMode}
          aria-pressed={zenMode}
          title="Toggle Zen Mode (Cmd/Ctrl+K Z)"
          className="h-5 px-1.5 rounded inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-white hover:bg-slate-800 whitespace-nowrap cursor-pointer"
        >
          <Maximize className="w-3 h-3" />
          <span className="hidden xl:inline">Zen</span>
        </button>

        <button
          type="button"
          onClick={() => setShortcutsModalOpen(true)}
          title="Keyboard Shortcuts"
          className="h-5 px-1.5 rounded inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-white hover:bg-slate-800 whitespace-nowrap cursor-pointer"
        >
          <Terminal className="w-3 h-3" />
          <span className="hidden xl:inline">Shortcuts</span>
        </button>
      </div>
    </footer>
  );
}
