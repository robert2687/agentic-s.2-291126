import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Analytics } from '@vercel/analytics/react';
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

const ActiveSessionView = lazy(async () => ({
  default: (await import('./components/ActiveSessionView')).ActiveSessionView,
}));

class WorkbenchErrorBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="space-y-3 p-6 text-sm">
        <p>Studio couldn’t open the workbench.</p>
        <button type="button" className="underline" onClick={() => window.location.reload()}>
          Reload Studio
        </button>
      </div>
    );
  }
}

export default function App() {
  const activeNav = useStudioStore((s) => s.activeNav);
  const setActiveNav = useStudioStore((s) => s.setActiveNav);
  const theme = useStudioStore((s) => s.theme);
  const compatModalDismissed = useStudioStore((s) => s.compatModalDismissed);
  const dismissCompatModal = useStudioStore((s) => s.dismissCompatModal);
  const hydrate = useStudioStore((s) => s.hydrate);
  const pendingProjects = useStudioStore((s) => s.pendingProjectChanges);
  const cacheFailed = useStudioStore((s) => s.projectCacheFailed);
  const syncNotice = useStudioStore((s) => s.projectSyncNotice);
  const dismissSyncNotice = useStudioStore((s) => s.dismissProjectSyncNotice);
  const syncProjects = useStudioStore((s) => s.syncProjects);

  const [forceCompatOpen, setForceCompatOpen] = useState(false);
  const chordActiveRef = useRef(false);
  const chordTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    void hydrate();
    const retry = () => void syncProjects();
    window.addEventListener('online', retry);
    window.addEventListener('focus', retry);
    return () => {
      window.removeEventListener('online', retry);
      window.removeEventListener('focus', retry);
    };
  }, [hydrate, syncProjects]);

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
      const { activeNav, activeProjectId } = useStudioStore.getState();
      if (activeProjectId && activeNav !== 'session') {
        setActiveNav('session');
        fn();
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

      <div className="flex flex-1 min-w-0 flex-col overflow-hidden">
        {(pendingProjects > 0 || cacheFailed || syncNotice) && (
          <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-sm">
            <span role="status">
              {cacheFailed
                ? (pendingProjects > 0
                  ? 'Changes are in memory. Keep this tab open until they sync or export a copy.'
                  : 'Offline storage is unavailable.')
                : pendingProjects > 0 ? 'Changes saved on this device. Sync pending.' : ''}
              {syncNotice && <span className="ml-1">{syncNotice}</span>}
            </span>
            {pendingProjects > 0 && (
              <button type="button" className="underline" onClick={() => void syncProjects()}>
                Retry sync
              </button>
            )}
            {syncNotice && (
              <button type="button" className="underline" onClick={dismissSyncNotice}>Dismiss</button>
            )}
          </div>
        )}
        <main
          className={
            activeNav === 'session'
              ? 'flex-1 min-w-0 min-h-0 overflow-hidden'
              : 'flex-1 min-w-0 min-h-0 overflow-y-auto'
          }
        >
          {activeNav === 'home' && <HomeView />}
          {activeNav === 'projects' && <ProjectsView />}
          {activeNav === 'session' && (
            <WorkbenchErrorBoundary>
              <Suspense fallback={<p role="status" className="p-6 text-sm">Loading workbench…</p>}>
                <ActiveSessionView />
              </Suspense>
            </WorkbenchErrorBoundary>
          )}
          {activeNav === 'templates' && <TemplatesView />}
          {activeNav === 'knowledge' && <KnowledgeBaseView />}
          {activeNav === 'agents' && <AgentsView />}
          {activeNav === 'settings' && (
            <SettingsView onOpenCompatCheck={() => setForceCompatOpen(true)} />
          )}
        </main>
      </div>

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
