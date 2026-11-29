import { create } from 'zustand';

export type PanelKey = 'sidebar' | 'agentStream' | 'bottomPanel';
export type FocusablePanelKey = PanelKey | 'center';
export type CenterTab = 'preview' | 'code' | 'tests' | 'versions';
export type BottomTab = 'terminal' | 'problems' | 'output';
export type SidebarTab = 'explorer' | 'navigation' | 'history';
export type MobilePanel = 'workspace' | 'files' | 'stream' | 'terminal';
export type VersionViewMode = 'diff' | 'snapshot';

export const LAYOUT_STORAGE_KEY = 'agentic-studio:layout-v1';
export const HORIZONTAL_AUTOSAVE_ID = 'agentic-studio-workbench-h-v1';
export const VERTICAL_AUTOSAVE_ID = 'agentic-studio-workbench-v-v1';

export interface PanelSizes {
  sidebar: number;
  agentStream: number;
  bottomPanel: number;
}

export const DEFAULT_PANEL_SIZES: PanelSizes = {
  sidebar: 18,
  agentStream: 24,
  bottomPanel: 28,
};

interface PersistedLayout {
  sidebar: boolean;
  agentStream: boolean;
  bottomPanel: boolean;
  zenMode: boolean;
  lastSizes: PanelSizes;
  centerTab: CenterTab;
  bottomTab: BottomTab;
  sidebarTab: SidebarTab;
}

function loadPersistedLayout(): Partial<PersistedLayout> {
  try {
    const raw = localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Partial<PersistedLayout>;
  } catch {
    return {};
  }
}

function savePersistedLayout(state: PersistedLayout): void {
  try {
    localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore quota errors
  }
}

export interface LayoutStore {
  // Core requested layout flags
  sidebar: boolean;
  agentStream: boolean;
  bottomPanel: boolean;
  zenMode: boolean;

  // Imperative tracking & restore state
  lastSizes: PanelSizes;
  focusedPanel: FocusablePanelKey;
  maximizedPanel: FocusablePanelKey | null;
  preMaximizeSnapshot: {
    sidebar: boolean;
    agentStream: boolean;
    bottomPanel: boolean;
  } | null;
  isDraggingHandle: boolean;

  // Sub-tabs & overlays
  centerTab: CenterTab;
  bottomTab: BottomTab;
  sidebarTab: SidebarTab;
  selectedFilePath: string;
  inspectedVersionId: string | null;
  versionViewMode: VersionViewMode;
  commandPaletteOpen: boolean;
  shortcutsModalOpen: boolean;
  mobileActivePanel: MobilePanel;
  drawerOpen: 'sidebar' | 'agentStream' | null;
  layoutResetNonce: number;

  setSidebar: (open: boolean) => void;
  setAgentStream: (open: boolean) => void;
  setBottomPanel: (open: boolean) => void;
  setZenMode: (zen: boolean) => void;

  setLastSize: (panel: PanelKey, pct: number) => void;
  setFocusedPanel: (panel: FocusablePanelKey) => void;
  setMaximizedPanel: (panel: FocusablePanelKey | null) => void;
  setPreMaximizeSnapshot: (
    snap: { sidebar: boolean; agentStream: boolean; bottomPanel: boolean } | null
  ) => void;
  setIsDraggingHandle: (dragging: boolean) => void;

  setCenterTab: (tab: CenterTab) => void;
  setBottomTab: (tab: BottomTab) => void;
  setSidebarTab: (tab: SidebarTab) => void;
  setSelectedFilePath: (path: string) => void;
  setInspectedVersionId: (versionId: string | null) => void;
  setVersionViewMode: (mode: VersionViewMode) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setShortcutsModalOpen: (open: boolean) => void;
  setMobileActivePanel: (panel: MobilePanel) => void;
  setDrawerOpen: (drawer: 'sidebar' | 'agentStream' | null) => void;

  resetLayoutState: () => void;
}

const initial = loadPersistedLayout();

function persistSnapshot(s: LayoutStore) {
  savePersistedLayout({
    sidebar: s.sidebar,
    agentStream: s.agentStream,
    bottomPanel: s.bottomPanel,
    zenMode: s.zenMode,
    lastSizes: s.lastSizes,
    centerTab: s.centerTab,
    bottomTab: s.bottomTab,
    sidebarTab: s.sidebarTab,
  });
}

export const useLayoutStore = create<LayoutStore>((set, get) => ({
  sidebar: initial.sidebar ?? true,
  agentStream: initial.agentStream ?? true,
  bottomPanel: initial.bottomPanel ?? true,
  zenMode: initial.zenMode ?? false,

  lastSizes: {
    sidebar: initial.lastSizes?.sidebar ?? DEFAULT_PANEL_SIZES.sidebar,
    agentStream: initial.lastSizes?.agentStream ?? DEFAULT_PANEL_SIZES.agentStream,
    bottomPanel: initial.lastSizes?.bottomPanel ?? DEFAULT_PANEL_SIZES.bottomPanel,
  },
  focusedPanel: 'center',
  maximizedPanel: null,
  preMaximizeSnapshot: null,
  isDraggingHandle: false,

  centerTab: initial.centerTab ?? 'preview',
  bottomTab: initial.bottomTab ?? 'terminal',
  sidebarTab: initial.sidebarTab ?? 'explorer',
  selectedFilePath: 'src/App.tsx',
  inspectedVersionId: null,
  versionViewMode: 'diff',
  commandPaletteOpen: false,
  shortcutsModalOpen: false,
  mobileActivePanel: 'workspace',
  drawerOpen: null,
  layoutResetNonce: 0,

  setSidebar: (open) => {
    set({ sidebar: open });
    persistSnapshot(get());
  },

  setAgentStream: (open) => {
    set({ agentStream: open });
    persistSnapshot(get());
  },

  setBottomPanel: (open) => {
    set({ bottomPanel: open });
    persistSnapshot(get());
  },

  setZenMode: (zen) => {
    set({ zenMode: zen });
    persistSnapshot(get());
  },

  setLastSize: (panel, pct) => {
    if (pct < 8) return;
    set((s) => ({
      lastSizes: { ...s.lastSizes, [panel]: Math.round(pct * 10) / 10 },
    }));
    persistSnapshot(get());
  },

  setFocusedPanel: (panel) => set({ focusedPanel: panel }),
  setMaximizedPanel: (panel) => set({ maximizedPanel: panel }),
  setPreMaximizeSnapshot: (snap) => set({ preMaximizeSnapshot: snap }),
  setIsDraggingHandle: (dragging) => set({ isDraggingHandle: dragging }),

  setCenterTab: (tab) => {
    set({ centerTab: tab });
    persistSnapshot(get());
  },

  setBottomTab: (tab) => {
    set({ bottomTab: tab });
    persistSnapshot(get());
  },

  setSidebarTab: (tab) => {
    set({ sidebarTab: tab });
    persistSnapshot(get());
  },

  setSelectedFilePath: (path) => set({ selectedFilePath: path }),
  setInspectedVersionId: (versionId) => set({ inspectedVersionId: versionId }),
  setVersionViewMode: (mode) => set({ versionViewMode: mode }),
  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
  setShortcutsModalOpen: (open) => set({ shortcutsModalOpen: open }),
  setMobileActivePanel: (panel) => set({ mobileActivePanel: panel }),
  setDrawerOpen: (drawer) => set({ drawerOpen: drawer }),

  resetLayoutState: () => {
    try {
      localStorage.removeItem(LAYOUT_STORAGE_KEY);
      // Also clear react-resizable-panels persisted keys if any
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (
          k &&
          (k.includes(HORIZONTAL_AUTOSAVE_ID) || k.includes(VERTICAL_AUTOSAVE_ID))
        ) {
          localStorage.removeItem(k);
        }
      }
    } catch {
      // ignore
    }
    set((s) => ({
      sidebar: true,
      agentStream: true,
      bottomPanel: true,
      zenMode: false,
      maximizedPanel: null,
      preMaximizeSnapshot: null,
      lastSizes: { ...DEFAULT_PANEL_SIZES },
      centerTab: 'preview',
      bottomTab: 'terminal',
      sidebarTab: 'explorer',
      inspectedVersionId: null,
      versionViewMode: 'diff',
      drawerOpen: null,
      layoutResetNonce: s.layoutResetNonce + 1,
    }));
  },
}));
