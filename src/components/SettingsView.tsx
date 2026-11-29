import React from 'react';
import { CheckCircle2, Monitor, Moon, Server, ShieldCheck, Sun } from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import { Badge, Button, Card } from './ui/primitives';

export function SettingsView({ onOpenCompatCheck }: { onOpenCompatCheck: () => void }) {
  const theme = useStudioStore((s) => s.theme);
  const setTheme = useStudioStore((s) => s.setTheme);
  const defaultModel = useStudioStore((s) => s.defaultModel);
  const availableModels = useStudioStore((s) => s.availableModels);
  const setDefaultModel = useStudioStore((s) => s.setDefaultModel);
  const capabilities = useStudioStore((s) => s.capabilities);

  return (
    <div className="p-6 lg:p-10 max-w-4xl mx-auto space-y-6">
      <header className="border-b border-slate-200 dark:border-slate-800 pb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
          Settings
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Workspace appearance, default Gemini model selection, and server-side credential status.
        </p>
      </header>

      {/* Server-Side Credentials & API Keys (Read-Only Status) */}
      <Card className="p-5 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-md bg-emerald-500/15 text-emerald-500">
              <Server className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Server-Side API Credentials
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                API keys are managed exclusively via server environment secrets and never serialized
                to the browser.
              </p>
            </div>
          </div>
          <Badge variant="info">Server-Only</Badge>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
          <div className="rounded-md bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3.5 flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-mono font-medium text-slate-900 dark:text-slate-100">
                GEMINI_API_KEY
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Server process.env secret
              </p>
            </div>
            <Badge variant={capabilities?.hasGeminiKey ? 'success' : 'warning'}>
              <CheckCircle2 className="w-3 h-3" />
              {capabilities?.hasGeminiKey ? 'Configured' : 'Managed Externally'}
            </Badge>
          </div>

          <div className="rounded-md bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3.5 flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-mono font-medium text-slate-900 dark:text-slate-100">
                NVIDIA_API_KEY
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Server NIM secret
              </p>
            </div>
            <Badge variant={capabilities?.hasNvidiaKey ? 'success' : 'default'}>
              <CheckCircle2 className="w-3 h-3" />
              {capabilities?.hasNvidiaKey ? 'Configured' : 'Not Set'}
            </Badge>
          </div>

          <div className="rounded-md bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3.5 flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-mono font-medium text-slate-900 dark:text-slate-100">
                PERSISTENCE_STORE
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Postgres / Local fallback
              </p>
            </div>
            <Badge variant="info">
              {capabilities?.persistenceMode === 'supabase' ? 'Supabase Postgres' : 'Local + Cache'}
            </Badge>
          </div>
        </div>
      </Card>

      {/* Default Model */}
      <Card className="p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">Default Model</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Selected model for new LangGraph pipeline runs and refinement requests.
          </p>
        </div>

        <select
          aria-label="Default Gemini Model"
          value={defaultModel}
          onChange={(e) => setDefaultModel(e.target.value)}
          className="h-10 rounded-md bg-slate-100 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 px-3 text-sm text-slate-900 dark:text-slate-100"
        >
          {availableModels.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </Card>

      {/* Theme Switch */}
      <Card className="p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">Theme</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Dark command center palette is enabled by default.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-md bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setTheme('dark')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium cursor-pointer ${
              theme === 'dark'
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Moon className="w-3.5 h-3.5" />
            Dark
          </button>
          <button
            type="button"
            onClick={() => setTheme('light')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium cursor-pointer ${
              theme === 'light'
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Sun className="w-3.5 h-3.5" />
            Light
          </button>
        </div>
      </Card>

      {/* Browser Compatibility Check */}
      <Card className="p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-md bg-blue-600/15 text-blue-500">
            <Monitor className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              WebContainer & SharedArrayBuffer Diagnostics
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Inspect cross-origin isolation headers and browser compatibility status.
            </p>
          </div>
        </div>

        <Button variant="secondary" size="sm" onClick={onOpenCompatCheck}>
          <ShieldCheck className="w-3.5 h-3.5" />
          Run Diagnostics
        </Button>
      </Card>
    </div>
  );
}
