import { projectFingerprint } from '../../shared/quality';
import React, { useMemo, useState } from 'react';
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

  const quality = project.quality;
  const fingerprint = useMemo(() => quality?.fingerprint ? projectFingerprint(project.files) : undefined,
    [quality?.fingerprint, project.files]);
  const stale = Boolean(quality?.fingerprint && quality.fingerprint !== fingerprint);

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
            <h2 className="text-base font-semibold text-white">Workspace checks</h2>
            <p className="text-xs text-slate-400">
              Validates module contracts, zero-placeholder hygiene, and TypeScript/esbuild
              compilation.
            </p>
          </div>
          <Button variant="primary" size="sm" onClick={runChecks} disabled={running}>
            <Play className="w-3.5 h-3.5" />
            {running ? 'Running Checks...' : 'Run static checks'}
          </Button>
        </div>

        {quality && (
          <section aria-label="Generation QA results" className="space-y-4 rounded-lg border border-slate-800 bg-slate-900 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold">Generation quality</h3>
              <span className="text-sm capitalize text-slate-300">{quality.mode} · {stale ? 'Earlier version' : quality.verdict.replaceAll('-', ' ')}</span>
            </div>
            <dl className="grid gap-3 text-sm sm:grid-cols-3">
              <div><dt className="text-slate-400">Build</dt><dd className="capitalize">{quality.build}</dd></div>
              <div><dt className="text-slate-400">Visual quality</dt>
                <dd>{quality.visual.score === undefined ? quality.visual.status.replaceAll('-', ' ') :
                  `${quality.visual.score}/100 (target ${quality.visual.threshold})`}</dd></div>
              <div><dt className="text-slate-400">Generation duration</dt><dd>{(quality.durationMs / 1000).toFixed(1)}s</dd></div>
            </dl>
            {quality.bundle && (
              <p className="text-xs text-slate-400">
                Optimized bundle {Math.round(quality.bundle.jsBytes / 1024)} kB JS · {Math.round(quality.bundle.cssBytes / 1024)} kB CSS
                {quality.visual.attempts > 0 ? ` · ${quality.visual.attempts} visual reviews` : ''}
              </p>
            )}
            {quality.visual.detail && <p className="text-xs text-amber-300">{quality.visual.detail}</p>}
            {quality.checks.length > 0 && (
              <ul className="divide-y divide-slate-800 border-y border-slate-800">
                {quality.checks.map((check, index) => (
                  <li key={`${check.name}-${index}`} className="py-2 text-sm">
                    <div className="flex justify-between gap-3">
                      <span>{check.name}</span>
                      <span className={check.status === 'passed' ? 'text-emerald-300' : check.status === 'failed' ? 'text-rose-300' : 'text-amber-300'}>
                        {check.status}
                      </span>
                    </div>
                    {check.detail && <p className="mt-1 break-words text-xs text-slate-400">{check.detail}</p>}
                  </li>
                ))}
              </ul>
            )}
            {quality.visual.evaluation && quality.visual.evaluation.defects.length > 0 && (
              <div>
                <h4 className="text-xs font-semibold text-slate-300">Visual findings</h4>
                <ul className="mt-2 space-y-2 text-sm">
                  {quality.visual.evaluation.defects.map((defect, index) => (
                    <li key={index}><span className="capitalize text-slate-400">{defect.viewport} · </span>
                      {defect.issue} <span className="text-slate-400">{defect.remedy}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        )}

        {!results ? (
          <Card className="p-8 text-center space-y-2 bg-slate-900 border-slate-800">
            <p className="text-sm text-slate-300">No manual checks run for this session.</p>
            <p className="text-xs text-slate-500">
              Click "Run static checks" to execute bundle and static contract tests against{' '}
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
