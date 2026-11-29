import type { FocusablePanelKey } from '../store/useLayoutStore';

export type WorkbenchCommandEvent =
  | { type: 'toggle-sidebar' }
  | { type: 'toggle-agent-stream' }
  | { type: 'toggle-bottom-panel' }
  | { type: 'toggle-maximize-panel'; panel?: FocusablePanelKey }
  | { type: 'toggle-zen-mode' }
  | { type: 'exit-zen-mode' }
  | { type: 'reset-layout' };

const EVENT_NAME = 'agentic-studio:workbench-command';

export function dispatchWorkbenchCommand(detail: WorkbenchCommandEvent): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<WorkbenchCommandEvent>(EVENT_NAME, { detail }));
}

export function subscribeWorkbenchCommand(
  handler: (detail: WorkbenchCommandEvent) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const listener = (event: Event) => {
    const custom = event as CustomEvent<WorkbenchCommandEvent>;
    if (custom.detail) {
      handler(custom.detail);
    }
  };
  window.addEventListener(EVENT_NAME, listener);
  return () => window.removeEventListener(EVENT_NAME, listener);
}

export function isMacOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
}

export function modKeyLabel(): string {
  return isMacOS() ? 'Cmd' : 'Ctrl';
}
