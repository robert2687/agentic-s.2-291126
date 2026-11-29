import React, { useMemo } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  MonitorCheck,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { detectBrowserCompatibility } from '../lib/utils';
import { Button, Card } from './ui/primitives';

interface CompatibilityGuardProps {
  forceOpen?: boolean;
  onDismiss: () => void;
}

export function CompatibilityGuard({ forceOpen = false, onDismiss }: CompatibilityGuardProps) {
  const compat = useMemo(() => detectBrowserCompatibility(), []);

  if (compat.compatible && !forceOpen) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 backdrop-blur-sm p-4">
      <Card className="w-full max-w-2xl p-6 space-y-5 shadow-2xl border-slate-700">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-lg bg-amber-500/15 text-amber-400 border border-amber-500/30 shrink-0">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
              Browser Compatibility Issue
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              WebContainers require <code className="font-mono text-xs">SharedArrayBuffer</code> and
              cross-origin isolation headers (<code className="font-mono text-xs">COOP</code> /{' '}
              <code className="font-mono text-xs">COEP</code>) to boot Node.js inside the browser.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
          <div>
            <span className="text-slate-500 dark:text-slate-400 block">Detected Browser</span>
            <span className="font-medium text-slate-900 dark:text-slate-100">
              {compat.browserName} {compat.browserVersion ? `v${compat.browserVersion}` : ''}
            </span>
          </div>
          <div>
            <span className="text-slate-500 dark:text-slate-400 block">Isolation Status</span>
            <span className="font-mono text-slate-900 dark:text-slate-100">
              crossOriginIsolated: {String(compat.crossOriginIsolated)} · SharedArrayBuffer:{' '}
              {String(compat.hasSharedArrayBuffer)}
            </span>
          </div>
        </div>

        {compat.criticalIssues.length > 0 ? (
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-rose-500 dark:text-rose-400">
              Critical Issues
            </h3>
            <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
              {compat.criticalIssues.map((issue, i) => (
                <li
                  key={i}
                  className="flex items-start gap-2 bg-rose-500/10 border border-rose-500/20 rounded-md p-2.5"
                >
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-400 mt-0.5 shrink-0" />
                  <span>{issue}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-xs text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 rounded-md p-3">
            <MonitorCheck className="w-4 h-4 shrink-0" />
            <span>
              Cross-origin isolation and SharedArrayBuffer are active. Full WebContainer mode is
              supported.
            </span>
          </div>
        )}

        {compat.warnings.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-amber-500 dark:text-amber-400">Warnings</h3>
            <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
              {compat.warnings.map((w, i) => (
                <li
                  key={i}
                  className="bg-amber-500/10 border border-amber-500/20 rounded-md p-2.5"
                >
                  {w}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="text-xs text-slate-600 dark:text-slate-400 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md p-3">
          <strong className="text-slate-900 dark:text-slate-200">Hard-Refresh Hint:</strong>{' '}
          If you just updated host headers or proxy rules, press{' '}
          <kbd className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 font-mono text-[11px]">
            Ctrl+Shift+R
          </kbd>{' '}
          (Windows/Linux) or{' '}
          <kbd className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 font-mono text-[11px]">
            Cmd+Shift+R
          </kbd>{' '}
          (macOS) to reload without stale service worker cache.
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <a
              href="https://www.google.com/chrome/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-blue-500 hover:text-blue-400 underline underline-offset-2"
            >
              Download Chrome <ExternalLink className="w-3 h-3" />
            </a>
            <a
              href="https://www.microsoft.com/edge"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-blue-500 hover:text-blue-400 underline underline-offset-2"
            >
              Download Edge <ExternalLink className="w-3 h-3" />
            </a>
          </div>

          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => window.location.reload()}>
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </Button>
            <Button variant="primary" size="sm" onClick={onDismiss}>
              {compat.compatible ? 'Close' : 'Continue in Sandboxed Runtime'}
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
