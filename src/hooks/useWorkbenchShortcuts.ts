import { useEffect, useRef } from 'react';
import { isMacOS, subscribeWorkbenchCommand } from '../lib/workbenchEvents';
import { useLayoutStore } from '../store/layoutStore';
import { useLayoutStore as useWorkbenchUiStore } from '../store/useLayoutStore';

export interface WorkbenchShortcut {
  combo: string;
  label: string;
}

export const WORKBENCH_SHORTCUTS: WorkbenchShortcut[] = [
  { combo: 'Ctrl/Cmd + B', label: 'Toggle Primary Sidebar' },
  { combo: 'Ctrl/Cmd + Shift + A', label: 'Toggle Agent Stream' },
  { combo: 'Ctrl/Cmd + J', label: 'Toggle Bottom Terminal' },
  { combo: 'Ctrl/Cmd + Shift + M', label: 'Maximize / Restore Bottom' },
  { combo: 'Ctrl/Cmd + K Z', label: 'Toggle Zen Mode' },
  { combo: 'Ctrl/Cmd + 1 / 2 / 3 / 4', label: 'Switch Center Tab' },
  { combo: 'Alt + 0', label: 'Reset Workbench Layout' },
];

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('.monaco-editor'));
}

/**
 * Connects keyboard shortcuts and workbench command palette events directly
 * to layoutStore (sidebar, agentStream, bottom, maximizedBottom, zen, reset).
 */
export function useWorkbenchShortcuts(enabled = true) {
  const chordActiveRef = useRef(false);
  const chordTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!enabled) return;

    const unsubscribe = subscribeWorkbenchCommand((cmd) => {
      const store = useLayoutStore.getState();
      const ui = useWorkbenchUiStore.getState();

      switch (cmd.type) {
        case 'toggle-sidebar':
          store.toggle('sidebar');
          break;
        case 'toggle-agent-stream':
          store.toggle('agentStream');
          break;
        case 'toggle-bottom-panel':
          store.toggle('bottom');
          break;
        case 'toggle-maximize-panel':
          store.toggleMaximizeBottom();
          break;
        case 'toggle-zen-mode':
          store.toggleZen();
          break;
        case 'exit-zen-mode':
          if (store.zen) store.toggleZen();
          break;
        case 'reset-layout':
          store.reset();
          ui.resetLayoutState();
          break;
      }
    });

    const clearChord = () => {
      chordActiveRef.current = false;
      if (chordTimerRef.current) {
        clearTimeout(chordTimerRef.current);
        chordTimerRef.current = null;
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      const mac = isMacOS();
      const hasMod = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      const key = event.key.toLowerCase();
      const store = useLayoutStore.getState();
      const ui = useWorkbenchUiStore.getState();

      if (chordActiveRef.current) {
        clearChord();
        if (key === 'z' && !event.altKey) {
          event.preventDefault();
          store.toggleZen();
          return;
        }
      }

      if (event.key === 'Escape' && store.zen && !ui.commandPaletteOpen && !ui.shortcutsModalOpen) {
        event.preventDefault();
        store.toggleZen();
        return;
      }

      if (hasMod && !event.altKey) {
        if (event.shiftKey && key === 'a') {
          event.preventDefault();
          store.toggle('agentStream');
          return;
        }
        if (event.shiftKey && key === 'm') {
          event.preventDefault();
          store.toggleMaximizeBottom();
          return;
        }
        if (!event.shiftKey && key === 'b') {
          event.preventDefault();
          store.toggle('sidebar');
          return;
        }
        if (!event.shiftKey && (key === 'j' || key === '`')) {
          event.preventDefault();
          store.toggle('bottom');
          return;
        }
        if (!event.shiftKey && key === 'k') {
          event.preventDefault();
          chordActiveRef.current = true;
          if (chordTimerRef.current) clearTimeout(chordTimerRef.current);
          chordTimerRef.current = setTimeout(() => {
            chordActiveRef.current = false;
          }, 1500);
          return;
        }
      }

      if (isEditableTarget(event.target)) return;

      if (hasMod && !event.shiftKey && !event.altKey) {
        if (key === '1') {
          event.preventDefault();
          ui.setCenterTab('preview');
          return;
        }
        if (key === '2') {
          event.preventDefault();
          ui.setCenterTab('code');
          return;
        }
        if (key === '3') {
          event.preventDefault();
          ui.setCenterTab('tests');
          return;
        }
        if (key === '4') {
          event.preventDefault();
          ui.setCenterTab('versions');
          return;
        }
      }

      if (event.altKey && !hasMod && !event.shiftKey) {
        if (key === 'z') {
          event.preventDefault();
          store.toggleZen();
          return;
        }
        if (key === '0') {
          event.preventDefault();
          store.reset();
          ui.resetLayoutState();
          return;
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      unsubscribe();
      clearChord();
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [enabled]);

  return { shortcuts: WORKBENCH_SHORTCUTS };
}
