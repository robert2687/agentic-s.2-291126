import { useEffect, useRef, type ReactNode } from "react";
import {
  Panel,
  PanelGroup,
  PanelResizeHandle,
  type ImperativePanelHandle,
} from "react-resizable-panels";
import {
  PanelLeft,
  PanelBottom,
  Bot,
  Minus,
  Maximize2,
  Minimize2,
  Focus,
} from "lucide-react";
import { useLayoutStore, type PanelId } from "../../store/layoutStore";
import { useWorkbenchShortcuts } from "../../hooks/useWorkbenchShortcuts";

/** Each region is injected by the parent, so UI stays separate from layout logic. */
export interface WorkbenchProps {
  sidebar: ReactNode;      // file explorer / version history
  agentStream: ReactNode;  // agent log stream
  main: ReactNode;         // Preview / Code / Tests / Versions tabs (never collapsible)
  bottom: ReactNode;       // Terminal / Problems / Output
  statusInfo?: ReactNode;  // left side of the status bar (run state, tokens, cost)
}

// Panel sizes in percent. Tweak to taste.
const SIZES = {
  sidebar: { default: 18, min: 12, max: 35 },
  agentStream: { default: 28, min: 18, max: 50 },
  bottom: { default: 30, min: 10, max: 92 },
  bottomMaximized: 90,
};

/** Tells xterm/Monaco to refit after any panel resize (listen with window.addEventListener). */
let rafId = 0;
function notifyLayoutChanged(): void {
  cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(() => window.dispatchEvent(new Event("workbench:layout")));
}

/** Expand or collapse a panel only if its current state differs (avoids feedback loops). */
function syncPanel(ref: ImperativePanelHandle | null, open: boolean): void {
  if (!ref) return;
  if (open && ref.isCollapsed()) ref.expand();
  if (!open && !ref.isCollapsed()) ref.collapse();
}

/** Thin drag handle; double-click toggles the given panel (like VS Code sashes). */
function Handle({
  direction,
  panel,
}: {
  direction: "vertical" | "horizontal";
  panel: PanelId;
}) {
  const toggle = useLayoutStore((s) => s.toggle);
  const isVertical = direction === "vertical"; // vertical line between side-by-side panels
  return (
    <PanelResizeHandle
      className={`group relative flex shrink-0 items-center justify-center bg-slate-800 transition-colors hover:bg-blue-500 data-[resize-handle-state=drag]:bg-blue-500 ${
        isVertical ? "w-px cursor-col-resize" : "h-px cursor-row-resize"
      }`}
    >
      {/* Wider invisible hit area that also catches double-clicks */}
      <div
        onDoubleClick={() => toggle(panel)}
        className={`absolute z-10 ${isVertical ? "-inset-x-1 inset-y-0" : "-inset-y-1 inset-x-0"}`}
        aria-hidden
      />
    </PanelResizeHandle>
  );
}

/** Header with minimize / maximize controls for a panel. */
function PanelHeader({
  title,
  onMinimize,
  onMaximize,
  maximized,
}: {
  title: string;
  onMinimize: () => void;
  onMaximize?: () => void;
  maximized?: boolean;
}) {
  const btn = "rounded p-1 text-slate-400 hover:bg-slate-700 hover:text-slate-100";
  return (
    <div className="flex h-8 shrink-0 items-center justify-between border-b border-slate-800 px-3 text-xs font-medium uppercase tracking-wide text-slate-400">
      <span>{title}</span>
      <div className="flex items-center gap-1">
        {onMaximize && (
          <button
            className={btn}
            onClick={onMaximize}
            aria-label={maximized ? `Restore ${title}` : `Maximize ${title}`}
            title={maximized ? "Restore (Ctrl/Cmd+Shift+M)" : "Maximize (Ctrl/Cmd+Shift+M)"}
          >
            {maximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
        )}
        <button className={btn} onClick={onMinimize} aria-label={`Minimize ${title}`} title="Minimize">
          <Minus size={14} />
        </button>
      </div>
    </div>
  );
}

export function Workbench({ sidebar, agentStream, main, bottom, statusInfo }: WorkbenchProps) {
  useWorkbenchShortcuts();

  const { open, maximizedBottom, zen, setOpen, toggle, toggleMaximizeBottom, toggleZen, reset } =
    useLayoutStore();

  const sidebarRef = useRef<ImperativePanelHandle>(null);
  const agentRef = useRef<ImperativePanelHandle>(null);
  const bottomRef = useRef<ImperativePanelHandle>(null);
  const wasMaximized = useRef(false);

  // Store -> panels: apply open/closed state imperatively.
  useEffect(() => {
    syncPanel(sidebarRef.current, open.sidebar);
    syncPanel(agentRef.current, open.agentStream);
    syncPanel(bottomRef.current, open.bottom);
  }, [open]);

  // Store -> bottom panel size when maximizing or restoring.
  useEffect(() => {
    const p = bottomRef.current;
    if (!p) return;
    if (maximizedBottom) {
      p.resize(SIZES.bottomMaximized);
      wasMaximized.current = true;
    } else if (wasMaximized.current) {
      p.resize(SIZES.bottom.default);
      wasMaximized.current = false;
    }
  }, [maximizedBottom]);

  const toggleBtn = (active: boolean) =>
    `flex items-center gap-1 rounded px-2 py-0.5 text-xs transition-colors hover:bg-slate-700 ${
      active ? "text-blue-400" : "text-slate-400"
    }`;

  return (
    <div className="flex h-full w-full flex-col bg-slate-900 text-slate-200">
      <div className="flex min-h-0 flex-1">
        {/* Activity bar: quick reopen buttons for collapsed panels */}
        {!zen && (
          <nav
            aria-label="Panels"
            className="flex w-12 shrink-0 flex-col items-center gap-2 border-r border-slate-800 bg-slate-950 py-2"
          >
            <button
              className={toggleBtn(open.sidebar)}
              onClick={() => toggle("sidebar")}
              aria-label="Toggle sidebar"
              aria-expanded={open.sidebar}
              aria-controls="panel-sidebar"
              title="Sidebar (Ctrl/Cmd+B)"
            >
              <PanelLeft size={18} />
            </button>
            <button
              className={toggleBtn(open.agentStream)}
              onClick={() => toggle("agentStream")}
              aria-label="Toggle agent stream"
              aria-expanded={open.agentStream}
              aria-controls="panel-agent"
              title="Agent Stream (Ctrl/Cmd+Shift+A)"
            >
              <Bot size={18} />
            </button>
            <button
              className={toggleBtn(open.bottom)}
              onClick={() => toggle("bottom")}
              aria-label="Toggle terminal panel"
              aria-expanded={open.bottom}
              aria-controls="panel-bottom"
              title="Terminal (Ctrl/Cmd+J)"
            >
              <PanelBottom size={18} />
            </button>
          </nav>
        )}

        {/* autoSaveId persists panel sizes in localStorage */}
        <PanelGroup
          direction="horizontal"
          autoSaveId="workbench-horizontal"
          onLayout={notifyLayoutChanged}
          className="min-w-0 flex-1"
        >
          {/* Sidebar */}
          <Panel
            id="panel-sidebar"
            order={1}
            ref={sidebarRef}
            collapsible
            collapsedSize={0}
            defaultSize={SIZES.sidebar.default}
            minSize={SIZES.sidebar.min}
            maxSize={SIZES.sidebar.max}
            onCollapse={() => setOpen("sidebar", false)}
            onExpand={() => setOpen("sidebar", true)}
            className="flex flex-col overflow-hidden"
          >
            <PanelHeader title="Explorer" onMinimize={() => setOpen("sidebar", false)} />
            <div className="min-h-0 flex-1 overflow-auto">{sidebar}</div>
          </Panel>
          <Handle direction="vertical" panel="sidebar" />

          {/* Agent stream */}
          <Panel
            id="panel-agent"
            order={2}
            ref={agentRef}
            collapsible
            collapsedSize={0}
            defaultSize={SIZES.agentStream.default}
            minSize={SIZES.agentStream.min}
            maxSize={SIZES.agentStream.max}
            onCollapse={() => setOpen("agentStream", false)}
            onExpand={() => setOpen("agentStream", true)}
            className="flex flex-col overflow-hidden"
          >
            <PanelHeader title="Agent Stream" onMinimize={() => setOpen("agentStream", false)} />
            {/* aria-live so screen readers hear new agent messages */}
            <div className="min-h-0 flex-1 overflow-auto" aria-live="polite">
              {agentStream}
            </div>
          </Panel>
          <Handle direction="vertical" panel="agentStream" />

          {/* Centre column: main area on top, bottom panel below */}
          <Panel id="panel-center" order={3} minSize={30}>
            <PanelGroup
              direction="vertical"
              autoSaveId="workbench-vertical"
              onLayout={notifyLayoutChanged}
            >
              {/* Main area is never collapsible. Content is kept mounted. */}
              <Panel id="panel-main" order={1} minSize={8} className="overflow-hidden">
                {main}
              </Panel>
              <Handle direction="horizontal" panel="bottom" />

              {/* Bottom panel: terminal stays mounted when collapsed, so WebContainer keeps running */}
              <Panel
                id="panel-bottom"
                order={2}
                ref={bottomRef}
                collapsible
                collapsedSize={0}
                defaultSize={SIZES.bottom.default}
                minSize={SIZES.bottom.min}
                maxSize={SIZES.bottom.max}
                onCollapse={() => setOpen("bottom", false)}
                onExpand={() => setOpen("bottom", true)}
                className="flex flex-col overflow-hidden"
              >
                <PanelHeader
                  title="Terminal"
                  onMinimize={() => setOpen("bottom", false)}
                  onMaximize={toggleMaximizeBottom}
                  maximized={maximizedBottom}
                />
                <div className="min-h-0 flex-1 overflow-hidden">{bottom}</div>
              </Panel>
            </PanelGroup>
          </Panel>
        </PanelGroup>
      </div>

      {/* Status bar with panel toggles */}
      <footer className="flex h-6 shrink-0 items-center justify-between border-t border-slate-800 bg-slate-950 px-2 text-xs">
        <div className="flex items-center gap-3 text-slate-400">{statusInfo}</div>
        <div className="flex items-center gap-1">
          <button className={toggleBtn(open.sidebar)} onClick={() => toggle("sidebar")}>
            Sidebar
          </button>
          <button className={toggleBtn(open.agentStream)} onClick={() => toggle("agentStream")}>
            Agents
          </button>
          <button className={toggleBtn(open.bottom)} onClick={() => toggle("bottom")}>
            Terminal
          </button>
          <button className={toggleBtn(zen)} onClick={toggleZen} title="Zen Mode (Ctrl/Cmd+K Z)">
            <Focus size={12} /> Zen
          </button>
          <button className={toggleBtn(false)} onClick={reset}>
            Reset layout
          </button>
        </div>
      </footer>
    </div>
  );
}
