import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bug,
  ExternalLink,
  FileText,
  GripVertical,
  Loader2,
  Paperclip,
  RefreshCw,
  Send,
  ShieldCheck,
  Terminal,
  X,
} from 'lucide-react';
import { PreviewMessageSchema } from '../../shared/schemas';
import type { ProjectState } from '../../shared/types';
import { type Attachment, processFiles } from '../lib/attachments';
import { studioApi } from '../services/api';
import {
  applyPatch,
  areFileContentsEqual,
  isRuntimeSupported,
  startProject,
  stopDevServer,
  toProjectFiles,
  type ProjectFiles,
} from '../services/webcontainer';
import { useStudioStore } from '../store/useStudioStore';
import { Badge, Button } from './ui/primitives';

function buildPublicAssetMap(files: ProjectState['files']): Record<string, string> {
  const map: Record<string, string> = {};
  for (const f of files) {
    if (!f.path.startsWith('public/')) continue;
    const urlPath = `/${f.path.slice('public/'.length)}`;
    if (f.content.startsWith('data:')) {
      map[urlPath] = f.content;
    } else if (f.path.toLowerCase().endsWith('.svg')) {
      map[urlPath] = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(f.content)}`;
    }
  }
  return map;
}

function buildSandboxedSrcDoc(
  js: string,
  css: string,
  sessionToken: string,
  publicAssets: Record<string, string> = {}
): string {
  const safeJs = js.replace(/<\/script/gi, '<\\/script');
  const safeCss = css.replace(/<\/style/gi, '<\\/style');
  const tokenJson = JSON.stringify(sessionToken);
  const assetsJson = JSON.stringify(publicAssets).replace(/<\/script/gi, '<\\/script');
  const nonce = document.documentElement.dataset.studioPreviewNonce ?? '';
  const scriptNonce = /^[a-zA-Z0-9+/=]{24}$/.test(nonce) ? ` nonce="${nonce}"` : '';

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta http-equiv="Content-Security-Policy" content="form-action 'none'" />
    <style>${safeCss}</style>
    <style>
      #__agentic_error_overlay {
        display: none;
        position: fixed;
        inset: 0;
        background: rgba(2, 6, 23, 0.96);
        color: #fecdd3;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        padding: 24px;
        z-index: 99999;
        overflow: auto;
      }
    </style>
  </head>
  <body class="bg-slate-950 text-slate-100">
    <div id="root"></div>
    <div id="__agentic_error_overlay"></div>
    <script${scriptNonce}>
      (function () {
        window.__STUDIO_PREVIEW__ = true;
        var TOKEN = ${tokenJson};
        var reported = false;
        function reportError(message, stack) {
          var overlay = document.getElementById('__agentic_error_overlay');
          if (overlay) {
            overlay.style.display = 'block';
            overlay.textContent = 'Runtime Exception:\\n' + message + (stack ? '\\n\\n' + stack : '');
          }
          if (!reported) {
            reported = true;
            window.parent.postMessage({
              source: 'agentic-preview',
              sessionToken: TOKEN,
              type: 'runtime-error',
              payload: { level: 'error', message: String(message), stack: stack ? String(stack) : '' }
            }, '*');
          }
        }

        window.onerror = function (msg, _src, _line, _col, err) {
          reportError(msg || 'Unhandled runtime error', err && err.stack ? err.stack : '');
          return true;
        };

        window.addEventListener('unhandledrejection', function (event) {
          var reason = event.reason;
          reportError(
            reason && reason.message ? reason.message : String(reason || 'Unhandled Promise rejection'),
            reason && reason.stack ? reason.stack : ''
          );
        });

        window.__AGENTIC_REPORT_ERROR__ = reportError;

        var ASSETS = ${assetsJson};
        if (ASSETS && Object.keys(ASSETS).length > 0) {
          var resolveAsset = function (val) {
            if (typeof val !== 'string') return val;
            if (ASSETS[val]) return ASSETS[val];
            if (val.charAt(0) !== '/' && ASSETS['/' + val]) return ASSETS['/' + val];
            return val;
          };
          var srcDesc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
          if (srcDesc && srcDesc.set) {
            Object.defineProperty(HTMLImageElement.prototype, 'src', {
              configurable: true,
              enumerable: srcDesc.enumerable,
              get: srcDesc.get,
              set: function (v) { srcDesc.set.call(this, resolveAsset(v)); }
            });
          }
          var origSetAttr = Element.prototype.setAttribute;
          Element.prototype.setAttribute = function (name, value) {
            if (this instanceof HTMLImageElement && String(name).toLowerCase() === 'src') {
              return origSetAttr.call(this, name, resolveAsset(value));
            }
            return origSetAttr.call(this, name, value);
          };
        }
      })();
    </script>
    <script${scriptNonce}>
      try {
        ${safeJs}
        window.parent.postMessage({
          source: 'agentic-preview',
          sessionToken: ${tokenJson},
          type: 'ready',
          payload: { level: 'info', message: 'Preview mounted cleanly.' }
        }, '*');
      } catch (err) {
        if (window.__AGENTIC_REPORT_ERROR__) {
          window.__AGENTIC_REPORT_ERROR__(err && err.message ? err.message : String(err), err && err.stack ? err.stack : '');
        }
      }
    </script>
  </body>
</html>`;
}

export function PreviewFrame({ project }: { project: ProjectState }) {
  const isPipelineRunning = useStudioStore((s) => s.isPipelineRunning);
  const pipelineError = useStudioStore((s) => s.pipelineError);
  const updateActiveFile = useStudioStore((s) => s.updateActiveFile);
  const appendTerminalLine = useStudioStore((s) => s.appendTerminalLine);
  const appendOutputLine = useStudioStore((s) => s.appendOutputLine);
  const addProblem = useStudioStore((s) => s.addProblem);
  const clearProblems = useStudioStore((s) => s.clearProblems);
  const triggerPatcher = useStudioStore((s) => s.triggerPatcher);
  const refineActiveApp = useStudioStore((s) => s.refineActiveApp);

  const [srcDoc, setSrcDoc] = useState<string>('');
  const [bundleErrors, setBundleErrors] = useState<string[]>([]);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [isBundling, setIsBundling] = useState(false);
  const [refineText, setRefineText] = useState('');
  const [webContainerUrl, setWebContainerUrl] = useState<string | null>(null);
  const [useWebContainer, setUseWebContainer] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [refineOffset, setRefineOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDraggingRefine, setIsDraggingRefine] = useState(false);
  const [refineAttachments, setRefineAttachments] = useState<Attachment[]>([]);
  const [refineAttachError, setRefineAttachError] = useState<string | null>(null);

  const sandboxFrameRef = useRef<HTMLIFrameElement | null>(null);
  const sessionTokenRef = useRef<string>(Math.random().toString(36).slice(2));
  const lastAutoHealKeyRef = useRef<string>('');
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const refineFormRef = useRef<HTMLFormElement | null>(null);
  const refineFileInputRef = useRef<HTMLInputElement | null>(null);
  const dragStartRef = useRef<{
    pointerX: number;
    pointerY: number;
    originX: number;
    originY: number;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  } | null>(null);
  const wcBootedProjectRef = useRef<string | null>(null);
  const wcFilesSnapshotRef = useRef<ProjectFiles>({});
  const wcSupported = useMemo(() => isRuntimeSupported(), []);

  useEffect(() => {
    if (!useWebContainer) {
      wcBootedProjectRef.current = null;
      wcFilesSnapshotRef.current = {};
      setWebContainerUrl(null);
      void stopDevServer();
    }
  }, [useWebContainer]);

  useEffect(() => {
    return () => {
      void stopDevServer();
    };
  }, []);

  const compileAndMount = useCallback(async () => {
    if (project.files.length === 0 || isPipelineRunning) return;

    if (useWebContainer && wcSupported) {
      const fileMap = toProjectFiles(project.files);
      const prevSnapshot = wcFilesSnapshotRef.current;
      const sameProject = wcBootedProjectRef.current === project.id;
      const samePackageJson = areFileContentsEqual(
        prevSnapshot['package.json'],
        fileMap['package.json']
      );

      const hasDeletions = Object.keys(prevSnapshot).some((p) => !(p in fileMap));

      if (sameProject && samePackageJson && webContainerUrl && !hasDeletions) {
        const changed: ProjectFiles = {};
        for (const [path, content] of Object.entries(fileMap)) {
          if (!areFileContentsEqual(prevSnapshot[path], content)) {
            changed[path] = content;
          }
        }
        wcFilesSnapshotRef.current = fileMap;
        if (Object.keys(changed).length > 0) {
          await applyPatch(changed);
          appendOutputLine(
            `WebContainer hot-patched ${Object.keys(changed).length} file(s).`
          );
        }
        return;
      }

      setIsBundling(true);
      setRuntimeError(null);
      if (!sameProject) {
        setWebContainerUrl(null);
        lastAutoHealKeyRef.current = '';
      }
      wcBootedProjectRef.current = project.id;
      wcFilesSnapshotRef.current = fileMap;

      try {
        await startProject(fileMap, {
          onOutput: (chunk) => {
            window.dispatchEvent(new CustomEvent('wc:output', { detail: chunk }));
            const clean = chunk.trimEnd();
            if (clean) appendTerminalLine(clean);
          },
          onServerReady: (_port, url) => {
            setWebContainerUrl(url);
            setIsBundling(false);
            clearProblems();
            appendTerminalLine(`\x1b[32m[webcontainer]\x1b[0m Dev server ready at ${url}`);
            appendOutputLine(`WebContainer dev server ready at ${url}`);
          },
          onError: (err) => {
            window.dispatchEvent(new CustomEvent('wc:error', { detail: err }));
            setIsBundling(false);
            setRuntimeError(err);
            addProblem({ source: 'runtime', file: 'webcontainer', line: 1, message: err });
            appendTerminalLine(`\x1b[31m[webcontainer-error]\x1b[0m ${err}`);
            appendOutputLine(`WebContainer error: ${err}`);
            const key = `wc:${err}`;
            if (!isPipelineRunning && !project.escalated && lastAutoHealKeyRef.current !== key) {
              lastAutoHealKeyRef.current = key;
              void triggerPatcher(err, undefined, { autoHeal: true });
            }
          },
        });
      } catch (err) {
        setIsBundling(false);
        const msg = err instanceof Error ? err.message : String(err);
        setRuntimeError(msg);
        addProblem({ source: 'runtime', file: 'webcontainer', line: 1, message: msg });
      }
      return;
    }

    setIsBundling(true);
    setBundleErrors([]);
    setRuntimeError(null);
    const token = Math.random().toString(36).slice(2);
    sessionTokenRef.current = token;

    try {
      const res = await studioApi.bundlePreview(project.files);
      if (!res.ok) {
        const errs = (res.errors ?? []).map((e) => `${e.file}:${e.line}:${e.column} - ${e.text}`);
        setBundleErrors(errs);
        setSrcDoc('');
        for (const e of res.errors ?? []) {
          addProblem({
            source: 'bundler',
            file: e.file,
            line: e.line,
            message: e.text,
          });
        }
        appendTerminalLine(`\x1b[31m[bundler]\x1b[0m ${errs.join(' | ')}`);
        appendOutputLine(`Bundler error: ${errs.join(' | ')}`);

        const key = `bundle:${errs.join('|')}`;
        if (!isPipelineRunning && !project.escalated && lastAutoHealKeyRef.current !== key) {
          lastAutoHealKeyRef.current = key;
          void triggerPatcher(errs.join('\n'), undefined, { autoHeal: true });
        }
      } else if (res.js !== undefined) {
        clearProblems();
        setSrcDoc(
          buildSandboxedSrcDoc(res.js, res.css ?? '', token, buildPublicAssetMap(project.files))
        );
        appendOutputLine('Preview bundle compiled cleanly.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Preview bundle failed';
      setBundleErrors([msg]);
      addProblem({ source: 'bundler', file: 'bundle', line: 1, message: msg });
    } finally {
      setIsBundling(false);
    }
  }, [
    project.id,
    project.files,
    project.escalated,
    useWebContainer,
    wcSupported,
    webContainerUrl,
    appendTerminalLine,
    appendOutputLine,
    addProblem,
    clearProblems,
    triggerPatcher,
    isPipelineRunning,
  ]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void compileAndMount();
    }, 180);
    return () => clearTimeout(timer);
  }, [compileAndMount, refreshTick]);

  // Strict origin + Zod-validated postMessage bridge from sandboxed iframe
  useEffect(() => {
    const handler = (event: MessageEvent) => {
      if (event.origin !== 'null' || event.source !== sandboxFrameRef.current?.contentWindow) return;

      const parsed = PreviewMessageSchema.safeParse(event.data);
      if (!parsed.success) return;
      if (parsed.data.sessionToken !== sessionTokenRef.current) return;

      if (parsed.data.type === 'runtime-error') {
        const errMsg = parsed.data.payload.message;
        const stack = parsed.data.payload.stack;
        setRuntimeError(errMsg);
        addProblem({ source: 'runtime', file: 'src/App.tsx', line: 1, message: errMsg });
        appendTerminalLine(`\x1b[31m[preview-runtime]\x1b[0m ${errMsg}`);
        appendOutputLine(`Runtime exception: ${errMsg}`);

        const key = `runtime:${errMsg}`;
        if (!isPipelineRunning && !project.escalated && lastAutoHealKeyRef.current !== key) {
          lastAutoHealKeyRef.current = key;
          void triggerPatcher(errMsg, stack, { autoHeal: true });
        }
      } else if (parsed.data.type === 'ready') {
        setRuntimeError(null);
        lastAutoHealKeyRef.current = '';
      }
    };

    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, [appendTerminalLine, appendOutputLine, addProblem, isPipelineRunning, project.escalated, triggerPatcher]);

  const handleSimulateBug = () => {
    const appFile = project.files.find(
      (f) => f.path === 'src/App.tsx' || f.path === 'src/App.jsx'
    );
    if (!appFile) return;

    // Reset auto-heal deduplication key so simulated bug always triggers the Patcher loop
    lastAutoHealKeyRef.current = '';

    // Inject a deterministic runtime TypeError into the root App component
    const isTs = appFile.path.endsWith('.tsx');
    const bugSnippet = isTs
      ? `\n  // Simulated runtime bug injected for Patcher verification\n  const __simulatedPayload: { items?: string[] } = {};\n  const __crashTrigger = (__simulatedPayload.items as string[]).map((x) => x.toUpperCase());\n`
      : `\n  // Simulated runtime bug injected for Patcher verification\n  const __simulatedPayload = {};\n  const __crashTrigger = __simulatedPayload.items.map((x) => x.toUpperCase());\n`;

    let patchedContent = appFile.content;
    const returnIdx = patchedContent.indexOf('return (');
    if (returnIdx !== -1) {
      patchedContent =
        patchedContent.slice(0, returnIdx) + bugSnippet + patchedContent.slice(returnIdx);
    } else {
      patchedContent = `const __crash = undefined.items.map((x) => x);\n${patchedContent}`;
    }

    appendTerminalLine(
      `\x1b[33m[simulate-bug]\x1b[0m Injected TypeError into ${appFile.path} to demonstrate autonomous Patcher recovery.`
    );
    updateActiveFile(appFile.path, patchedContent);
  };

  const addRefineFiles = async (files: File[]) => {
    if (files.length === 0) return;
    const { added, errors } = await processFiles(files, refineAttachments);
    if (added.length > 0) {
      setRefineAttachments((prev) => [...prev, ...added]);
    }
    setRefineAttachError(errors.length > 0 ? errors.join(' · ') : null);
  };

  const handleRefineSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refineText.trim() || isPipelineRunning) return;
    const msg = refineText.trim();
    const attachments = refineAttachments;
    setRefineText('');
    setRefineAttachments([]);
    setRefineAttachError(null);
    await refineActiveApp(msg, attachments);
  };

  const clampOffset = useCallback((x: number, y: number) => {
    const bounds = dragStartRef.current;
    if (!bounds) return { x, y };
    return {
      x: Math.min(bounds.maxX, Math.max(bounds.minX, x)),
      y: Math.min(bounds.maxY, Math.max(bounds.minY, y)),
    };
  }, []);

  useEffect(() => {
    if (!isDraggingRefine) return;

    const handlePointerMove = (e: PointerEvent) => {
      const start = dragStartRef.current;
      if (!start) return;
      const next = clampOffset(
        start.originX + (e.clientX - start.pointerX),
        start.originY + (e.clientY - start.pointerY)
      );
      setRefineOffset(next);
    };

    const handlePointerUp = () => {
      dragStartRef.current = null;
      setIsDraggingRefine(false);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [isDraggingRefine, clampOffset]);

  const startRefineDrag = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('input, button[type="submit"], textarea, select, [data-no-drag="true"]')) {
      return;
    }

    e.preventDefault();
    const viewport = viewportRef.current;
    const formEl = refineFormRef.current;
    let minX = -320;
    let maxX = 320;
    let minY = -480;
    let maxY = 16;

    if (viewport && formEl) {
      const vpRect = viewport.getBoundingClientRect();
      const formRect = formEl.getBoundingClientRect();
      const pad = 8;
      // Current screen box minus current refineOffset gives the rest box at (0, 0)
      const restLeft = formRect.left - refineOffset.x;
      const restRight = formRect.right - refineOffset.x;
      const restTop = formRect.top - refineOffset.y;
      const restBottom = formRect.bottom - refineOffset.y;

      minX = vpRect.left + pad - restLeft;
      maxX = vpRect.right - pad - restRight;
      minY = vpRect.top + pad - restTop;
      maxY = vpRect.bottom - pad - restBottom;
    }

    dragStartRef.current = {
      pointerX: e.clientX,
      pointerY: e.clientY,
      originX: refineOffset.x,
      originY: refineOffset.y,
      minX: Math.min(minX, refineOffset.x),
      maxX: Math.max(maxX, refineOffset.x),
      minY: Math.min(minY, refineOffset.y),
      maxY: Math.max(maxY, refineOffset.y),
    };
    setIsDraggingRefine(true);
  };

  const handleGripKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    const step = e.shiftKey ? 24 : 10;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setRefineOffset((o) => ({ ...o, x: o.x - step }));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setRefineOffset((o) => ({ ...o, x: o.x + step }));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setRefineOffset((o) => ({ ...o, y: o.y - step }));
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setRefineOffset((o) => ({ ...o, y: Math.min(8, o.y + step) }));
    } else if (e.key === 'Home' || e.key === '0') {
      e.preventDefault();
      setRefineOffset({ x: 0, y: 0 });
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-slate-950 relative">
      {/* Browser Chrome Bar */}
      <div className="h-11 px-3 flex items-center justify-between gap-3 bg-slate-900 border-b border-slate-800 shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <Badge variant="info" className="font-mono">
            localhost:5173
          </Badge>
          <div className="flex-1 max-w-md h-7 px-2.5 rounded bg-slate-950 border border-slate-800 flex items-center gap-2 text-xs font-mono text-slate-400 truncate">
            <span className="truncate">
              {useWebContainer && webContainerUrl ? webContainerUrl : 'https://localhost:5173/'}
            </span>
          </div>
          {wcSupported && (
            <button
              type="button"
              onClick={() => setUseWebContainer((v) => !v)}
              className="px-2 py-1 rounded text-[11px] font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer whitespace-nowrap"
            >
              {useWebContainer ? 'WebContainer Active' : 'Switch to WebContainer'}
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            variant="outline"
            size="sm"
            onClick={handleSimulateBug}
            disabled={isPipelineRunning}
            title="Inject a runtime TypeError to trigger the self-healing Patcher"
            className="text-amber-400 border-amber-500/30 hover:bg-amber-500/10"
          >
            <Bug className="w-3.5 h-3.5" />
            Simulate Bug
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setRefreshTick((t) => t + 1)}
            aria-label="Reload preview"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isBundling ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </div>

      {/* Status / Healing / Escalation Banners */}
      {isPipelineRunning && (
        <div className="px-4 py-2 bg-blue-950/60 border-b border-blue-800/60 flex items-center gap-2 text-xs text-blue-200">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-400" />
          <span>Agent pipeline active — live preview will hot-reload upon completion...</span>
        </div>
      )}

      {(bundleErrors.length > 0 || runtimeError || pipelineError) && (
        <div className="px-4 py-2.5 bg-rose-950/70 border-b border-rose-800/70 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-200">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span className="font-mono truncate">
              {pipelineError || runtimeError || bundleErrors[0]}
            </span>
          </div>
          {!isPipelineRunning && (
            <Button
              variant="danger"
              size="sm"
              onClick={() =>
                triggerPatcher(runtimeError || bundleErrors.join('\n') || pipelineError || 'Fix error')
              }
            >
              Retry Patcher
            </Button>
          )}
        </div>
      )}

      {/* Preview Viewport */}
      <div ref={viewportRef} className="flex-1 relative min-h-0 bg-slate-950 overflow-hidden">
        {isDraggingRefine && (
          <div className="fixed inset-0 z-50 cursor-grabbing" aria-hidden="true" />
        )}
        {useWebContainer && webContainerUrl ? (
          <iframe
            title="WebContainer Live Preview"
            src={webContainerUrl}
            sandbox="allow-scripts allow-same-origin allow-forms"
            className="w-full h-full border-0 bg-slate-950"
          />
        ) : srcDoc ? (
          <iframe
            ref={sandboxFrameRef}
            title="Sandboxed Live Preview"
            sandbox="allow-scripts allow-forms"
            srcDoc={srcDoc}
            className="w-full h-full border-0 bg-slate-950"
          />
        ) : (
          <div className="h-full flex flex-col items-center justify-center gap-2 text-xs text-slate-400 p-6 text-center">
            {isBundling ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin text-blue-400" />
                <span>Compiling React + Tailwind bundle...</span>
              </>
            ) : (
              <>
                <Terminal className="w-5 h-5 text-slate-500" />
                <span>Waiting for valid application bundle...</span>
              </>
            )}
          </div>
        )}

        {/* Floating "Ask the agent to refine..." input */}
        <form
          ref={refineFormRef}
          onSubmit={handleRefineSubmit}
          onDragOver={(e) => {
            if (Array.from(e.dataTransfer.types).includes('Files')) e.preventDefault();
          }}
          onDrop={(e) => {
            e.preventDefault();
            void addRefineFiles(Array.from(e.dataTransfer.files));
          }}
          style={{ transform: `translate3d(${refineOffset.x}px, ${refineOffset.y}px, 0)` }}
          className="absolute bottom-4 left-4 right-4 max-w-xl mx-auto z-20 space-y-1.5"
        >
          {(refineAttachments.length > 0 || refineAttachError) && (
            <div className="flex flex-wrap items-center gap-1.5 px-2 py-1.5 rounded-lg bg-slate-900/95 backdrop-blur-md border border-slate-700 shadow-lg">
              {refineAttachments.map((att) => (
                <div
                  key={att.id}
                  className="inline-flex items-center gap-1.5 rounded bg-slate-950 border border-slate-800 px-1.5 py-0.5 text-[11px] text-slate-200"
                >
                  {att.kind === 'image' && att.previewUrl ? (
                    <img
                      src={att.previewUrl}
                      alt={att.name}
                      className="w-4 h-4 rounded object-cover"
                    />
                  ) : (
                    <FileText className="w-3 h-3 text-blue-400 shrink-0" />
                  )}
                  <span className="max-w-30 truncate font-mono">{att.name}</span>
                  {att.kind === 'image' && att.assetBytes && (
                    <button
                      type="button"
                      data-no-drag="true"
                      onClick={() =>
                        setRefineAttachments((prev) =>
                          prev.map((item) =>
                            item.id === att.id
                              ? { ...item, saveAsAsset: !item.saveAsAsset }
                              : item
                          )
                        )
                      }
                      title="Include original image at public/assets/ for <img src=&quot;/assets/...&quot; />"
                      className={`rounded px-1 py-0.5 text-[10px] font-medium border transition-colors cursor-pointer ${
                        att.saveAsAsset
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                          : 'bg-slate-900 text-slate-400 border-slate-700 hover:text-slate-200'
                      }`}
                    >
                      {att.saveAsAsset ? 'Asset ✓' : '+ Asset'}
                    </button>
                  )}
                  <button
                    type="button"
                    data-no-drag="true"
                    aria-label={`Remove ${att.name}`}
                    onClick={() =>
                      setRefineAttachments((prev) => prev.filter((item) => item.id !== att.id))
                    }
                    className="text-slate-400 hover:text-rose-400 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
              {refineAttachError && (
                <span className="text-[11px] text-rose-300 truncate">{refineAttachError}</span>
              )}
            </div>
          )}

          <div
            onPointerDown={startRefineDrag}
            className={`flex items-center gap-2 p-1.5 rounded-lg bg-slate-900/95 backdrop-blur-md border shadow-xl select-none transition-colors ${
              isDraggingRefine
                ? 'border-blue-500 cursor-grabbing'
                : 'border-slate-700 cursor-grab'
            }`}
          >
            <button
              type="button"
              onDoubleClick={() => setRefineOffset({ x: 0, y: 0 })}
              onKeyDown={handleGripKeyDown}
              aria-label="Move refine bar (drag or use arrow keys, double-click to reset)"
              title="Drag to move (double-click to reset)"
              className="p-1 rounded text-slate-500 hover:text-slate-200 hover:bg-slate-800/80 cursor-grab active:cursor-grabbing shrink-0 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-500"
            >
              <GripVertical className="w-3.5 h-3.5" />
            </button>
            <ShieldCheck className="w-4 h-4 text-blue-400 shrink-0" />
            <input
              ref={refineFileInputRef}
              type="file"
              multiple
              accept="image/*,.txt,.md,.json,.csv,.js,.jsx,.ts,.tsx,.css,.html,.svg,.yaml,.yml"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = '';
                void addRefineFiles(files);
              }}
              className="hidden"
            />
            <input
              type="text"
              value={refineText}
              onChange={(e) => setRefineText(e.target.value)}
              onPaste={(e) => {
                const files = Array.from(e.clipboardData.files);
                if (files.length > 0) {
                  e.preventDefault();
                  void addRefineFiles(files);
                }
              }}
              placeholder="Ask the agent to refine..."
              disabled={isPipelineRunning}
              className="flex-1 bg-transparent text-xs sm:text-sm text-slate-100 placeholder:text-slate-400 focus:outline-none px-1.5 py-1.5 cursor-text select-text"
            />
            <button
              type="button"
              data-no-drag="true"
              onClick={() => refineFileInputRef.current?.click()}
              disabled={isPipelineRunning}
              title="Attach image or text reference"
              aria-label="Attach image or text reference"
              className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer shrink-0 disabled:opacity-50"
            >
              <Paperclip className="w-3.5 h-3.5" />
            </button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={!refineText.trim() || isPipelineRunning}
            >
              <Send className="w-3.5 h-3.5" />
              Refine
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
