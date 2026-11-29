import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Bot,
  Command,
  Cpu,
  FolderKanban,
  Home,
  Keyboard,
  Layers,
  PanelLeftClose,
  PanelLeftOpen,
  PlaySquare,
  Settings,
} from 'lucide-react';
import type { NavSection } from '../../shared/types';
import { cn } from '../lib/utils';
import { useLayoutStore } from '../store/layoutStore';
import { useLayoutStore as useWorkbenchUiStore } from '../store/useLayoutStore';
import { useStudioStore } from '../store/useStudioStore';

const COLLAPSED_WIDTH = 56; // w-14
const EXPANDED_WIDTH = 240; // w-60
const MAX_WIDTH = 320;
const LABEL_THRESHOLD = 132;
const COLLAPSED_KEY = 'nav-collapsed';
const WIDTH_KEY = 'agentic-studio-activity-width';

const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string; size?: number | string }>;
}> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'projects', label: 'Projects', icon: FolderKanban },
  { id: 'session', label: 'Active Session', icon: PlaySquare },
  { id: 'templates', label: 'Templates', icon: Layers },
  { id: 'knowledge', label: 'Knowledge Base', icon: BookOpen },
  { id: 'agents', label: 'Agents', icon: Bot },
  { id: 'settings', label: 'Settings', icon: Settings },
];

function readInitialCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

function readInitialWidth(collapsed: boolean): number {
  if (collapsed) return COLLAPSED_WIDTH;
  try {
    const raw = localStorage.getItem(WIDTH_KEY);
    if (raw) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed >= LABEL_THRESHOLD) {
        return Math.min(MAX_WIDTH, parsed);
      }
    }
  } catch {
    // ignore storage errors
  }
  return EXPANDED_WIDTH;
}

export function ActivityBar() {
  const activeNav = useStudioStore((s) => s.activeNav);
  const setActiveNav = useStudioStore((s) => s.setActiveNav);
  const isPipelineRunning = useStudioStore((s) => s.isPipelineRunning);

  const zen = useLayoutStore((s) => s.zen);
  const setCommandPaletteOpen = useWorkbenchUiStore((s) => s.setCommandPaletteOpen);
  const setShortcutsModalOpen = useWorkbenchUiStore((s) => s.setShortcutsModalOpen);

  const [collapsed, setCollapsed] = useState<boolean>(readInitialCollapsed);
  const [width, setWidth] = useState<number>(() => readInitialWidth(readInitialCollapsed()));
  const lastExpandedWidthRef = useRef<number>(width >= LABEL_THRESHOLD ? width : EXPANDED_WIDTH);
  const [isDragging, setIsDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; width: number } | null>(null);

  const applyWidth = useCallback((nextWidth: number) => {
    const clamped = Math.min(MAX_WIDTH, Math.max(COLLAPSED_WIDTH, Math.round(nextWidth)));
    const nextCollapsed = clamped < LABEL_THRESHOLD;
    setWidth(clamped);
    setCollapsed(nextCollapsed);
    if (!nextCollapsed) {
      lastExpandedWidthRef.current = clamped;
    }
    try {
      localStorage.setItem(COLLAPSED_KEY, nextCollapsed ? '1' : '0');
      localStorage.setItem(WIDTH_KEY, String(clamped));
    } catch {
      // ignore storage errors
    }
    requestAnimationFrame(() => window.dispatchEvent(new Event('workbench:layout')));
  }, []);

  const toggle = useCallback(() => {
    setCollapsed((c) => {
      const nextCollapsed = !c;
      const nextWidth = nextCollapsed ? COLLAPSED_WIDTH : lastExpandedWidthRef.current;
      setWidth(nextWidth);
      try {
        localStorage.setItem(COLLAPSED_KEY, nextCollapsed ? '1' : '0');
        localStorage.setItem(WIDTH_KEY, String(nextWidth));
      } catch {
        // ignore storage errors
      }
      requestAnimationFrame(() => window.dispatchEvent(new Event('workbench:layout')));
      return nextCollapsed;
    });
  }, []);

  useEffect(() => {
    if (!isDragging) return;

    const handlePointerMove = (e: PointerEvent) => {
      const start = dragStartRef.current;
      if (!start) return;
      applyWidth(start.width + (e.clientX - start.x));
    };

    const handlePointerUp = () => {
      dragStartRef.current = null;
      setIsDragging(false);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [isDragging, applyWidth]);

  if (zen && activeNav === 'session') return null;

  const isExpanded = !collapsed && width >= LABEL_THRESHOLD;

  const handleStartResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragStartRef.current = { x: e.clientX, width };
    setIsDragging(true);
  };

  const handleSeparatorKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      applyWidth(width + 16);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      applyWidth(width - 16);
    } else if (e.key === 'Home') {
      e.preventDefault();
      applyWidth(COLLAPSED_WIDTH);
    } else if (e.key === 'End') {
      e.preventDefault();
      applyWidth(EXPANDED_WIDTH);
    }
  };

  return (
    <aside
      aria-label="Activity Bar"
      style={{ width: `${width}px` }}
      className={cn(
        'relative flex h-full flex-col justify-between border-r border-slate-300 dark:border-slate-800 bg-slate-200/80 dark:bg-slate-950 py-2 shrink-0 select-none z-20 overflow-hidden',
        !isDragging && 'transition-[width] duration-200'
      )}
    >
      {isDragging && <div className="fixed inset-0 z-50 cursor-col-resize" aria-hidden="true" />}

      <div className="flex flex-col gap-1 w-full">
        {/* Top Brand & Collapse Toggle */}
        <div
          className={cn(
            'flex items-center px-2 mb-1',
            isExpanded ? 'justify-between gap-2' : 'flex-col gap-1.5'
          )}
        >
          <button
            type="button"
            onClick={() => setActiveNav('home')}
            title={!isExpanded ? 'Agentic Studio PRO EDITION' : undefined}
            aria-label="Agentic Studio Home"
            className={cn(
              'rounded flex items-center shrink-0 cursor-pointer transition-colors',
              isExpanded
                ? 'flex-1 min-w-0 h-9 px-2 gap-2 hover:bg-slate-300/60 dark:hover:bg-slate-900 text-left'
                : 'w-9 h-9 justify-center bg-blue-600 text-white hover:bg-blue-500'
            )}
          >
            <span
              className={cn(
                'flex items-center justify-center rounded shrink-0',
                isExpanded ? 'w-6 h-6 bg-blue-600 text-white' : 'w-4 h-4'
              )}
            >
              <Cpu className="w-4 h-4" />
            </span>
            {isExpanded && (
              <div className="min-w-0 flex-1 flex items-center gap-1.5">
                <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                  Agentic Studio
                </span>
                <span className="px-1.5 py-0.5 rounded bg-blue-600/20 text-blue-600 dark:text-blue-400 border border-blue-500/30 text-[9px] font-semibold tracking-wider shrink-0">
                  PRO
                </span>
              </div>
            )}
          </button>

          <button
            type="button"
            onClick={toggle}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!collapsed}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="rounded p-2 text-slate-500 dark:text-slate-400 hover:bg-slate-300/60 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white cursor-pointer shrink-0 transition-colors"
          >
            {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
          </button>
        </div>

        {/* Navigation Links */}
        <nav aria-label="Primary Navigation" className="flex flex-col gap-1 px-2">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const isActive = activeNav === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveNav(id)}
                title={!isExpanded ? label : undefined}
                aria-label={label}
                aria-current={isActive ? 'page' : undefined}
                className={cn(
                  'relative flex items-center rounded py-2 text-sm transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500',
                  isExpanded ? 'gap-3 px-3 justify-start' : 'justify-center px-2',
                  isActive
                    ? 'text-blue-600 dark:text-white bg-slate-300/60 dark:bg-slate-800/80'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-300/50 dark:hover:bg-slate-800'
                )}
              >
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-1.5 bottom-1.5 w-0.5 bg-blue-500 rounded-r"
                  />
                )}
                <Icon size={18} className="shrink-0" />
                {isExpanded && <span className="truncate text-xs font-medium">{label}</span>}
                {id === 'session' && isPipelineRunning && (
                  <span
                    aria-label="Pipeline active"
                    className={cn(
                      'w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0',
                      isExpanded ? 'ml-auto' : 'absolute top-2 right-2'
                    )}
                  />
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Utility Actions */}
      <div className="flex flex-col gap-1 px-2 pt-2 border-t border-slate-300 dark:border-slate-800">
        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          title={!isExpanded ? 'Command Palette (Cmd/Ctrl+Shift+P)' : undefined}
          aria-label="Open Command Palette"
          className={cn(
            'flex items-center rounded py-2 text-slate-600 dark:text-slate-300 hover:bg-slate-300/50 dark:hover:bg-slate-800 cursor-pointer transition-colors',
            isExpanded ? 'gap-3 px-3 justify-start' : 'justify-center px-2'
          )}
        >
          <Command size={18} className="shrink-0" />
          {isExpanded && <span className="truncate text-xs font-medium">Command Palette</span>}
        </button>
        <button
          type="button"
          onClick={() => setShortcutsModalOpen(true)}
          title={!isExpanded ? 'Keyboard Shortcuts' : undefined}
          aria-label="Open Keyboard Shortcuts"
          className={cn(
            'flex items-center rounded py-2 text-slate-600 dark:text-slate-300 hover:bg-slate-300/50 dark:hover:bg-slate-800 cursor-pointer transition-colors',
            isExpanded ? 'gap-3 px-3 justify-start' : 'justify-center px-2'
          )}
        >
          <Keyboard size={18} className="shrink-0" />
          {isExpanded && <span className="truncate text-xs font-medium">Shortcuts</span>}
        </button>
      </div>

      {/* Right-Edge Resize Handle */}
      <div
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label="Resize navigation sidebar"
        aria-valuemin={COLLAPSED_WIDTH}
        aria-valuemax={MAX_WIDTH}
        aria-valuenow={width}
        onPointerDown={handleStartResize}
        onDoubleClick={toggle}
        onKeyDown={handleSeparatorKeyDown}
        title="Drag to resize (double-click to toggle)"
        className={cn(
          'absolute top-0 right-0 bottom-0 w-1.5 cursor-col-resize z-30 transition-colors focus-visible:outline-none focus-visible:bg-blue-500',
          isDragging ? 'bg-blue-500' : 'hover:bg-blue-500/70'
        )}
      />
    </aside>
  );
}
