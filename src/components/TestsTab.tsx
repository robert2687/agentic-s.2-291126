import React, { useState } from 'react';
import { CheckCircle2, Play, XCircle } from 'lucide-react';
import type { ProjectState } from '../../shared/types';
import { studioApi } from '../services/api';
import { useStudioStore } from '../store/useStudioStore';
import { Button, Card } from './ui/primitives';

interface TestResult {
  name: string;
  passed: boolean;
  detail: string;
  durationMs: number;
}

export function TestsTab({ project }: { project: ProjectState }) {
  const appendTerminalLine = useStudioStore((s) => s.appendTerminalLine);
  const appendOutputLine = useStudioStore((s) => s.appendOutputLine);
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<TestResult[] | null>(null);

  const runChecks = async () => {
    setRunning(true);
    const checks: TestResult[] = [];

    // 1. Entry point & package.json check
    const t0 = performance.now();
    const hasEntry = project.files.some(
      (f) =>
        f.path === 'src/App.tsx' ||
        f.path === 'src/App.jsx' ||
        f.path === 'src/main.tsx' ||
        f.path === 'src/main.jsx'
    );
    const hasPkg = project.files.some((f) => f.path === 'package.json');
    checks.push({
      name: 'Workspace Manifest & Entry Point',
      passed: hasEntry && hasPkg,
      detail:
        hasEntry && hasPkg
          ? 'Found package.json and React entry module.'
          : 'Missing package.json or src/App.tsx entry file.',
      durationMs: Math.max(1, Math.round(performance.now() - t0)),
    });

    // 2. Placeholder / TODO hygiene check
    const t1 = performance.now();
    const todoMatches = project.files.filter(
      (f) => /\bTODO\b|\bFIXME\b|placeholder implementation/i.test(f.content)
    );
    checks.push({
      name: 'Zero-TODO & Completeness Check',
      passed: todoMatches.length === 0,
      detail:
        todoMatches.length === 0
          ? `Verified ${project.files.length} files contain no unfinished TODO markers.`
          : `Found incomplete markers in: ${todoMatches.map((m) => m.path).join(', ')}`,
      durationMs: Math.max(1, Math.round(performance.now() - t1)),
    });

    // 3. Default App export check
    const t2 = performance.now();
    const appFile = project.files.find((f) => f.path === 'src/App.tsx' || f.path === 'src/App.jsx');
    const hasDefaultExport = Boolean(
      appFile && /export\s+default\s+/.test(appFile.content)
    );
    checks.push({
      name: 'React Root Export Contract',
      passed: hasDefaultExport,
      detail: hasDefaultExport
        ? `${appFile?.path ?? 'src/App.tsx'} provides a valid default component export.`
        : 'App entry file is missing a default export.',
      durationMs: Math.max(1, Math.round(performance.now() - t2)),
    });

    // 4. Server-side esbuild + Tailwind v4 compile verification
    const t3 = performance.now();
    try {
      const bundle = await studioApi.bundlePreview(project.files);
      checks.push({
        name: 'esbuild + Tailwind v4 Bundle Verification',
        passed: bundle.ok,
        detail: bundle.ok
          ? `Compiled ${Math.round((bundle.js?.length ?? 0) / 1024)} KB bundle cleanly.`
          : (bundle.errors ?? []).map((e) => `${e.file}:${e.line} ${e.text}`).join('; '),
        durationMs: Math.max(1, Math.round(performance.now() - t3)),
      });
    } catch (err) {
      checks.push({
        name: 'esbuild + Tailwind v4 Bundle Verification',
        passed: false,
        detail: err instanceof Error ? err.message : 'Bundle verification request failed',
        durationMs: Math.max(1, Math.round(performance.now() - t3)),
      });
    }

    setResults(checks);
    const passedCount = checks.filter((c) => c.passed).length;
    const summary = `Verification suite finished: ${passedCount}/${checks.length} checks passed.`;
    appendTerminalLine(`\x1b[36m[tests]\x1b[0m ${summary}`);
    appendOutputLine(summary);
    setRunning(false);
  };

  return (
    <div className="flex-1 overflow-y-auto p-6 bg-slate-950 text-slate-100">
      <div className="max-w-3xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <h2 className="text-base font-semibold text-white">Automated Verification Suite</h2>
            <p className="text-xs text-slate-400">
              Validates module contracts, zero-placeholder hygiene, and TypeScript/esbuild
              compilation.
            </p>
          </div>
          <Button variant="primary" size="sm" onClick={runChecks} disabled={running}>
            <Play className="w-3.5 h-3.5" />
            {running ? 'Running Checks...' : 'Run All Checks'}
          </Button>
        </div>

        {!results ? (
          <Card className="p-8 text-center space-y-2 bg-slate-900 border-slate-800">
            <p className="text-sm text-slate-300">No verification run recorded yet.</p>
            <p className="text-xs text-slate-500">
              Click "Run All Checks" to execute bundle and static contract tests against{' '}
              {project.files.length} workspace files.
            </p>
          </Card>
        ) : (
          <div className="space-y-2.5">
            {results.map((r) => (
              <Card
                key={r.name}
                className="p-4 bg-slate-900 border-slate-800 flex items-start justify-between gap-4"
              >
                <div className="flex items-start gap-3">
                  {r.passed ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
                  ) : (
                    <XCircle className="w-4 h-4 text-rose-400 mt-0.5 shrink-0" />
                  )}
                  <div className="space-y-1">
                    <div className="text-sm font-medium text-white">{r.name}</div>
                    <div className="text-xs font-mono text-slate-400">{r.detail}</div>
                  </div>
                </div>
                <span className="text-xs font-mono text-slate-500 tabular-nums shrink-0">
                  {r.durationMs} ms
                </span>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
