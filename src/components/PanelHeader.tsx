import React from 'react';
import { Maximize2, Minimize2, Minus, X } from 'lucide-react';
import { cn } from '../lib/utils';

interface PanelHeaderProps {
  title: string;
  isMaximized?: boolean;
  shortcutHint?: string;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onClose: () => void;
  leftSlot?: React.ReactNode;
  className?: string;
}

export function PanelHeader({
  title,
  isMaximized = false,
  shortcutHint,
  onMinimize,
  onToggleMaximize,
  onClose,
  leftSlot,
  className,
}: PanelHeaderProps) {
  return (
    <div
      className={cn(
        'h-9 px-2.5 flex items-center justify-between gap-2 bg-slate-900 border-b border-slate-800 shrink-0 select-none',
        className
      )}
    >
      <div className="flex items-center gap-2 min-w-0">
        {leftSlot ? (
          leftSlot
        ) : (
          <span className="text-[11px] font-semibold tracking-wide text-slate-300 truncate">
            {title}
          </span>
        )}
      </div>

      <div className="flex items-center gap-0.5 shrink-0">
        <button
          type="button"
          onClick={onMinimize}
          title={`Minimize ${title}${shortcutHint ? ` (${shortcutHint})` : ''}`}
          aria-label={`Minimize ${title}`}
          className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onToggleMaximize}
          title={
            isMaximized
              ? `Restore ${title} (Cmd/Ctrl+Shift+M)`
              : `Maximize ${title} (Cmd/Ctrl+Shift+M)`
          }
          aria-label={isMaximized ? `Restore ${title}` : `Maximize ${title}`}
          aria-pressed={isMaximized}
          className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
        >
          {isMaximized ? (
            <Minimize2 className="w-3.5 h-3.5 text-blue-400" />
          ) : (
            <Maximize2 className="w-3.5 h-3.5" />
          )}
        </button>
        <button
          type="button"
          onClick={onClose}
          title={`Close ${title}${shortcutHint ? ` (${shortcutHint})` : ''}`}
          aria-label={`Close ${title}`}
          className="p-1 rounded text-slate-400 hover:text-rose-400 hover:bg-slate-800 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
