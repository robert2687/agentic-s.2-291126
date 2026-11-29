import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Bot,
  Command,
  FolderKanban,
  Home,
  Keyboard,
  Layers,
  Maximize,
  Maximize2,
  PanelBottom,
  PanelLeft,
  PlaySquare,
  RotateCcw,
  Search,
  Settings,
  Sparkles,
} from 'lucide-react';
import { cn } from '../lib/utils';
import { dispatchWorkbenchCommand, modKeyLabel } from '../lib/workbenchEvents';
import { useLayoutStore } from '../store/useLayoutStore';
import { useStudioStore } from '../store/useStudioStore';

interface PaletteItem {
  id: string;
  label: string;
  category: 'View' | 'Navigate' | 'Help';
  shortcut?: string;
  icon: React.ComponentType<{ className?: string }>;
  run: () => void;
}

export function CommandPalette() {
  const open = useLayoutStore((s) => s.commandPaletteOpen);
  const setOpen = useLayoutStore((s) => s.setCommandPaletteOpen);
  const setShortcutsModalOpen = useLayoutStore((s) => s.setShortcutsModalOpen);
  const setActiveNav = useStudioStore((s) => s.setActiveNav);
  const activeNav = useStudioStore((s) => s.activeNav);

  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const mod = modKeyLabel();

  const ensureSession = (fn: () => void) => {
    if (activeNav !== 'session') {
      setActiveNav('session');
      setTimeout(fn, 30);
    } else {
      fn();
    }
  };

  const items = useMemo<PaletteItem[]>(
    () => [
      {
        id: 'view-toggle-sidebar',
        label: 'View: Toggle Sidebar',
        category: 'View',
        shortcut: `${mod}+B`,
        icon: PanelLeft,
        run: () => ensureSession(() => dispatchWorkbenchCommand({ type: 'toggle-sidebar' })),
      },
      {
        id: 'view-toggle-terminal',
        label: 'View: Toggle Terminal',
        category: 'View',
        shortcut: `${mod}+J`,
        icon: PanelBottom,
        run: () => ensureSession(() => dispatchWorkbenchCommand({ type: 'toggle-bottom-panel' })),
      },
      {
        id: 'view-toggle-stream',
        label: 'View: Toggle Agent Stream',
        category: 'View',
        shortcut: `${mod}+Shift+A`,
        icon: Sparkles,
        run: () => ensureSession(() => dispatchWorkbenchCommand({ type: 'toggle-agent-stream' })),
      },
      {
        id: 'view-maximize-panel',
        label: 'View: Maximize / Restore Focused Panel',
        category: 'View',
        shortcut: `${mod}+Shift+M`,
        icon: Maximize2,
        run: () => ensureSession(() => dispatchWorkbenchCommand({ type: 'toggle-maximize-panel' })),
      },
      {
        id: 'view-toggle-zen',
        label: 'View: Toggle Zen Mode',
        category: 'View',
        shortcut: `${mod}+K Z`,
        icon: Maximize,
        run: () => ensureSession(() => dispatchWorkbenchCommand({ type: 'toggle-zen-mode' })),
      },
      {
        id: 'view-reset-layout',
        label: 'View: Reset Layout',
        category: 'View',
        icon: RotateCcw,
        run: () => {
          if (activeNav !== 'session') setActiveNav('session');
          dispatchWorkbenchCommand({ type: 'reset-layout' });
        },
      },
      {
        id: 'help-shortcuts',
        label: 'Help: Keyboard Shortcuts',
        category: 'Help',
        icon: Keyboard,
        run: () => setShortcutsModalOpen(true),
      },
      {
        id: 'nav-home',
        label: 'Go to Home',
        category: 'Navigate',
        icon: Home,
        run: () => setActiveNav('home'),
      },
      {
        id: 'nav-projects',
        label: 'Go to Projects',
        category: 'Navigate',
        icon: FolderKanban,
        run: () => setActiveNav('projects'),
      },
      {
        id: 'nav-session',
        label: 'Go to Active Session',
        category: 'Navigate',
        icon: PlaySquare,
        run: () => setActiveNav('session'),
      },
      {
        id: 'nav-templates',
        label: 'Go to Templates',
        category: 'Navigate',
        icon: Layers,
        run: () => setActiveNav('templates'),
      },
      {
        id: 'nav-knowledge',
        label: 'Go to Knowledge Base',
        category: 'Navigate',
        icon: BookOpen,
        run: () => setActiveNav('knowledge'),
      },
      {
        id: 'nav-agents',
        label: 'Go to Agents',
        category: 'Navigate',
        icon: Bot,
        run: () => setActiveNav('agents'),
      },
      {
        id: 'nav-settings',
        label: 'Go to Settings',
        category: 'Navigate',
        icon: Settings,
        run: () => setActiveNav('settings'),
      },
    ],
    [activeNav, mod, setActiveNav, setShortcutsModalOpen]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) || item.category.toLowerCase().includes(q)
    );
  }, [items, query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  useEffect(() => {
    if (selectedIndex >= filtered.length) {
      setSelectedIndex(0);
    }
  }, [filtered.length, selectedIndex]);

  if (!open) return null;

  const executeItem = (item: PaletteItem) => {
    setOpen(false);
    item.run();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((i) => (filtered.length === 0 ? 0 : (i + 1) % filtered.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((i) =>
        filtered.length === 0 ? 0 : (i - 1 + filtered.length) % filtered.length
      );
    } else if (e.key === 'Enter' && filtered[selectedIndex]) {
      e.preventDefault();
      executeItem(filtered[selectedIndex]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-start justify-center pt-[12vh] p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Command Palette"
    >
      <div className="w-full max-w-lg rounded-lg bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden">
        <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-slate-800">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Type a command or search view..."
            aria-label="Search commands"
            className="flex-1 bg-transparent text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
          <kbd className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-[10px] font-mono text-slate-400">
            Esc
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto py-1.5" role="listbox">
          {filtered.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-slate-500">
              No matching commands found.
            </div>
          ) : (
            filtered.map((item, idx) => {
              const Icon = item.icon;
              const selected = idx === selectedIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => executeItem(item)}
                  className={cn(
                    'w-full px-3.5 py-2 flex items-center justify-between gap-3 text-left text-xs cursor-pointer transition-colors',
                    selected
                      ? 'bg-blue-600/20 text-white'
                      : 'text-slate-300 hover:bg-slate-800/70'
                  )}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={cn(
                        'w-3.5 h-3.5 shrink-0',
                        selected ? 'text-blue-400' : 'text-slate-400'
                      )}
                    />
                    <span className="truncate font-medium">{item.label}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {item.shortcut && (
                      <kbd className="px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700 text-[10px] font-mono text-slate-300">
                        {item.shortcut}
                      </kbd>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="px-3.5 py-2 bg-slate-950/70 border-t border-slate-800 flex items-center justify-between text-[11px] text-slate-500">
          <span className="inline-flex items-center gap-1.5">
            <Command className="w-3 h-3" />
            Command Palette
          </span>
          <span>Arrows to navigate · Enter to run</span>
        </div>
      </div>
    </div>
  );
}
