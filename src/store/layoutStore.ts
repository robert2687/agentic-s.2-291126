import { create } from "zustand";
import { persist } from "zustand/middleware";

/** Panels that can be collapsed. The editor/preview area is never collapsible. */
export type PanelId = "sidebar" | "agentStream" | "bottom";

type OpenMap = Record<PanelId, boolean>;

interface LayoutState {
  open: OpenMap;                 // is each panel expanded?
  maximizedBottom: boolean;      // bottom panel fills the workbench
  zen: boolean;                  // everything hidden except the editor/preview
  zenSnapshot: OpenMap | null;   // layout to restore when leaving Zen Mode

  toggle: (id: PanelId) => void;
  setOpen: (id: PanelId, open: boolean) => void;
  toggleMaximizeBottom: () => void;
  toggleZen: () => void;
  reset: () => void;
}

const DEFAULT_OPEN: OpenMap = { sidebar: true, agentStream: true, bottom: true };

export const useLayoutStore = create<LayoutState>()(
  persist(
    (set, get) => ({
      open: DEFAULT_OPEN,
      maximizedBottom: false,
      zen: false,
      zenSnapshot: null,

      toggle: (id) => get().setOpen(id, !get().open[id]),

      // Idempotent: returns the same state if nothing changes (prevents sync loops
      // between the store and the panels' onCollapse/onExpand callbacks).
      setOpen: (id, open) =>
        set((s) => {
          if (s.open[id] === open) return s;
          return {
            open: { ...s.open, [id]: open },
            // Manually reopening a panel while in Zen Mode leaves Zen Mode.
            zen: open ? false : s.zen,
            zenSnapshot: open ? null : s.zenSnapshot,
            // Closing the bottom panel also ends maximize.
            maximizedBottom: id === "bottom" && !open ? false : s.maximizedBottom,
          };
        }),

      toggleMaximizeBottom: () =>
        set((s) => ({
          maximizedBottom: !s.maximizedBottom,
          // Maximizing implies the bottom panel must be open.
          open: !s.maximizedBottom ? { ...s.open, bottom: true } : s.open,
        })),

      toggleZen: () =>
        set((s) => {
          if (s.zen) {
            // Leave Zen Mode: restore the previous layout.
            return { zen: false, open: s.zenSnapshot ?? DEFAULT_OPEN, zenSnapshot: null };
          }
          return {
            zen: true,
            zenSnapshot: s.open,
            maximizedBottom: false,
            open: { sidebar: false, agentStream: false, bottom: false },
          };
        }),

      reset: () =>
        set({ open: DEFAULT_OPEN, maximizedBottom: false, zen: false, zenSnapshot: null }),
    }),
    {
      name: "agentic-studio-layout", // localStorage key
      partialize: (s) => ({
        open: s.open,
        maximizedBottom: s.maximizedBottom,
        zen: s.zen,
        zenSnapshot: s.zenSnapshot,
      }),
    }
  )
);
