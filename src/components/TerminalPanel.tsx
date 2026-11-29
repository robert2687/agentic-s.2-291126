import React, { useEffect, useRef } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal as XTerm } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { Trash2, Terminal as TerminalIcon } from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';

export function TerminalPanel() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const writtenCountRef = useRef(0);
  const inputBufferRef = useRef('');

  const terminalLines = useStudioStore((s) => s.terminalLines);
  const clearTerminal = useStudioStore((s) => s.clearTerminal);
  const appendTerminalLine = useStudioStore((s) => s.appendTerminalLine);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const term = new XTerm({
      cursorBlink: true,
      fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
      fontSize: 12,
      lineHeight: 1.45,
      theme: {
        background: '#020617',
        foreground: '#e2e8f0',
        cursor: '#3b82f6',
        selectionBackground: 'rgba(59, 130, 246, 0.3)',
      },
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(el);
    fitAddon.fit();

    termRef.current = term;
    fitRef.current = fitAddon;
    writtenCountRef.current = 0;

    // Write initial buffer
    const initialLines = useStudioStore.getState().terminalLines;
    for (const line of initialLines) {
      term.writeln(line);
    }
    writtenCountRef.current = initialLines.length;
    term.write('\r\n\x1b[34m$\x1b[0m ');

    const handleCommand = (cmd: string) => {
      const clean = cmd.trim();
      const state = useStudioStore.getState();
      const active = state.projects.find((p) => p.id === state.activeProjectId);

      if (!clean) {
        term.write('\x1b[34m$\x1b[0m ');
        return;
      }

      if (clean === 'help') {
        term.writeln('Available commands: help, clear, ls, status, patch');
      } else if (clean === 'clear') {
        term.clear();
        state.clearTerminal();
      } else if (clean === 'ls') {
        const files = active?.files.map((f) => f.path).join('  ') || '(no active files)';
        term.writeln(files);
      } else if (clean === 'status') {
        term.writeln(
          `Project: ${active?.name ?? 'none'} | Status: ${active?.status ?? 'idle'} | Retries: ${active?.retryCount ?? 0}/3`
        );
      } else if (clean === 'patch') {
        term.writeln('Triggering Patcher diagnostics check...');
        void state.triggerPatcher('Manual diagnostic verification requested from terminal.');
      } else {
        term.writeln(`\x1b[33mCommand not found:\x1b[0m ${clean} (try 'help')`);
      }
      term.write('\x1b[34m$\x1b[0m ');
    };

    const dataDisposable = term.onData((data) => {
      if (data === '\r') {
        term.write('\r\n');
        const cmd = inputBufferRef.current;
        inputBufferRef.current = '';
        handleCommand(cmd);
      } else if (data === '\u007F') {
        if (inputBufferRef.current.length > 0) {
          inputBufferRef.current = inputBufferRef.current.slice(0, -1);
          term.write('\b \b');
        }
      } else if (data >= ' ') {
        inputBufferRef.current += data;
        term.write(data);
      }
    });

    const handleLayoutResize = () => {
      if (el.offsetWidth === 0 || el.offsetHeight === 0) return;
      try {
        fitAddon.fit();
      } catch {
        // ignore resize errors during unmount
      }
    };

    const resizeObserver = new ResizeObserver(handleLayoutResize);
    resizeObserver.observe(el);
    window.addEventListener('workbench:layout', handleLayoutResize);

    return () => {
      dataDisposable.dispose();
      resizeObserver.disconnect();
      window.removeEventListener('workbench:layout', handleLayoutResize);
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [appendTerminalLine]);

  useEffect(() => {
    const term = termRef.current;
    if (!term) return;

    if (terminalLines.length < writtenCountRef.current) {
      term.clear();
      writtenCountRef.current = 0;
    }

    for (let i = writtenCountRef.current; i < terminalLines.length; i++) {
      term.writeln(terminalLines[i]);
    }
    writtenCountRef.current = terminalLines.length;
  }, [terminalLines]);

  return (
    <div className="h-full flex flex-col bg-slate-950">
      <div className="h-8 px-3 flex items-center justify-between bg-slate-900 border-b border-slate-800 text-xs text-slate-400">
        <div className="flex items-center gap-2">
          <TerminalIcon className="w-3.5 h-3.5 text-blue-400" />
          <span className="font-medium text-slate-200">Runtime Terminal (xterm.js)</span>
        </div>
        <button
          type="button"
          onClick={clearTerminal}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-200 cursor-pointer"
        >
          <Trash2 className="w-3 h-3" />
          Clear
        </button>
      </div>
      <div ref={containerRef} className="flex-1 px-2 py-1 overflow-hidden" />
    </div>
  );
}
