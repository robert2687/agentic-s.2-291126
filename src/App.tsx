import React, { useEffect, useRef, useState } from 'react';
import { Analytics } from '@vercel/analytics/react';
import { ActiveSessionView } from './components/ActiveSessionView';
import { ActivityBar } from './components/ActivityBar';
import { AgentsView } from './components/AgentsView';
import { CommandPalette } from './components/CommandPalette';
import { CompatibilityGuard } from './components/CompatibilityGuard';
import { HomeView } from './components/HomeView';
import { KeyboardShortcutsModal } from './components/KeyboardShortcutsModal';
import { KnowledgeBaseView } from './components/KnowledgeBaseView';
import { ProjectsView } from './components/ProjectsView';
import { SettingsView } from './components/SettingsView';
import { TemplatesView } from './components/TemplatesView';
import { dispatchWorkbenchCommand, isMacOS } from './lib/workbenchEvents';
import { useLayoutStore as usePanelLayoutStore } from './store/layoutStore';
import { useLayoutStore } from './store/useLayoutStore';
import { useStudioStore } from './store/useStudioStore';

export default function App() {
  const activeNav = useStudioStore((s) => s.activeNav);
  const setActiveNav = useStudioStore((s) => s.setActiveNav);
  const theme = useStudioStore((s) => s.theme);
  const compatModalDismissed = useStudioStore((s) => s.compatModalDismissed);
  const dismissCompatModal = useStudioStore((s) => s.dismissCompatModal);
  const hydrate = useStudioStore((s) => s.hydrate);

  const [forceCompatOpen, setForceCompatOpen] = useState(false);
  const chordActiveRef = useRef(false);
  const chordTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  useEffect(() => {
    const clearChord = () => {
      chordActiveRef.current = false;
      if (chordTimerRef.current) {
        clearTimeout(chordTimerRef.current);
        chordTimerRef.current = null;
      }
    };

    const ensureSessionThen = (fn: () => void) => {
      if (useStudioStore.getState().activeNav !== 'session') {
        setActiveNav('session');
        setTimeout(fn, 30);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const mac = isMacOS();
      const hasMod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      const key = e.key.toLowerCase();

      // Handle second key of Cmd/Ctrl+K Z chord when outside session view
      if (chordActiveRef.current) {
        clearChord();
        if (key === 'z' && !e.altKey && useStudioStore.getState().activeNav !== 'session') {
          e.preventDefault();
          ensureSessionThen(() => dispatchWorkbenchCommand({ type: 'toggle-zen-mode' }));
          return;
        }
      }

      if (e.key === 'Escape') {
        const layout = useLayoutStore.getState();
        if (layout.commandPaletteOpen) {
          layout.setCommandPaletteOpen(false);
          return;
        }
        if (layout.shortcutsModalOpen) {
          layout.setShortcutsModalOpen(false);
          return;
        }
        if (layout.drawerOpen) {
          layout.setDrawerOpen(null);
          return;
        }
        if (usePanelLayoutStore.getState().zen) {
          e.preventDefault();
          dispatchWorkbenchCommand({ type: 'exit-zen-mode' });
          return;
        }
      }

      if (!hasMod || e.altKey) return;

      // Cmd/Ctrl+Shift+P -> Command Palette
      if (e.shiftKey && key === 'p') {
        e.preventDefault();
        const layout = useLayoutStore.getState();
        layout.setCommandPaletteOpen(!layout.commandPaletteOpen);
        return;
      }

      // Cmd/Ctrl+Shift+A -> Toggle Agent Stream
      if (e.shiftKey && key === 'a') {
        e.preventDefault();
        ensureSessionThen(() => dispatchWorkbenchCommand({ type: 'toggle-agent-stream' }));
        return;
      }

      // Cmd/Ctrl+Shift+M -> Maximize / Restore Focused Panel
      if (e.shiftKey && key === 'm') {
        e.preventDefault();
        ensureSessionThen(() => dispatchWorkbenchCommand({ type: 'toggle-maximize-panel' }));
        return;
      }

      // Cmd/Ctrl+B -> Toggle Primary Sidebar
      if (!e.shiftKey && key === 'b') {
        e.preventDefault();
        ensureSessionThen(() => dispatchWorkbenchCommand({ type: 'toggle-sidebar' }));
        return;
      }

      // Cmd/Ctrl+J -> Toggle Bottom Panel (Terminal)
      if (!e.shiftKey && key === 'j') {
        e.preventDefault();
        ensureSessionThen(() => dispatchWorkbenchCommand({ type: 'toggle-bottom-panel' }));
        return;
      }

      // Cmd/Ctrl+K -> Begin chord (e.g. Cmd/Ctrl+K Z for Zen Mode)
      if (!e.shiftKey && key === 'k') {
        e.preventDefault();
        chordActiveRef.current = true;
        if (chordTimerRef.current) clearTimeout(chordTimerRef.current);
        chordTimerRef.current = setTimeout(() => {
          chordActiveRef.current = false;
        }, 1500);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      clearChord();
    };
  }, [setActiveNav]);

  return (
    <div className="h-screen flex overflow-hidden bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <ActivityBar />

      <main
        className={
          activeNav === 'session'
            ? 'flex-1 min-w-0 h-full overflow-hidden'
            : 'flex-1 min-w-0 h-full overflow-y-auto'
        }
      >
        {activeNav === 'home' && <HomeView />}
        {activeNav === 'projects' && <ProjectsView />}
        {activeNav === 'session' && <ActiveSessionView />}
        {activeNav === 'templates' && <TemplatesView />}
        {activeNav === 'knowledge' && <KnowledgeBaseView />}
        {activeNav === 'agents' && <AgentsView />}
        {activeNav === 'settings' && (
          <SettingsView onOpenCompatCheck={() => setForceCompatOpen(true)} />
        )}
      </main>

      <CommandPalette />
      <KeyboardShortcutsModal />

      {(!compatModalDismissed || forceCompatOpen) && (
        <CompatibilityGuard
          forceOpen={forceCompatOpen}
          onDismiss={() => {
            setForceCompatOpen(false);
            dismissCompatModal();
          }}
        />
      )}

      <Analytics />
    </div>
  );
}
