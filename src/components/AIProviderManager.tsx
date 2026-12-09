import React, { useEffect, useMemo, useState } from 'react';
import { Activity, CircleAlert, Cpu, Database, KeyRound, Plus, RefreshCw, ShieldCheck, Trash2, Wifi } from 'lucide-react';
import type {
  AIModelDetails,
  AIProviderAnalytics,
  AIProviderPreferences,
  AIProviderSummary,
} from '../../shared/types';
import { studioApi } from '../services/api';
import { useStudioStore } from '../store/useStudioStore';
import { Badge, Button, Card, Input, Textarea } from './ui/primitives';

type View = 'providers' | 'models' | 'routing' | 'analytics';
interface ProviderDraft {
  providerType: string;
  apiKey: string;
  baseUrl: string;
  manualModels: string;
  allowProjectData: boolean;
}

const agentRoles = [
  ['planning-agent', 'Planning Agent', 'planner'],
  ['architect-agent', 'Architect Agent', 'architect'],
  ['frontend-developer-agent', 'Frontend Developer Agent', 'designer, components, coder'],
  ['backend-developer-agent', 'Backend Developer Agent', 'backend'],
  ['database-agent', 'Database Agent', 'No separate database stage is currently in the generation graph'],
  ['debugging-agent', 'Debugging Agent', 'patcher'],
  ['testing-agent', 'Testing Agent', 'validator, functional QA'],
  ['security-agent', 'Security Agent', 'No separate security stage is currently in the generation graph'],
  ['documentation-agent', 'Documentation Agent', 'No separate documentation stage is currently in the generation graph'],
  ['code-review-agent', 'Code Review Agent', 'visual QA, optimization'],
] as const;

const costLabels: Record<AIModelDetails['costClass'], string> = {
  free: 'Free · provider-verified',
  trial: 'Trial credits',
  paid: 'Paid',
  local: 'Local inference',
  unverified: 'Price unverified',
};

function pricePerMillion(value: number) {
  return `$${(value * 1_000_000).toFixed(value === 0 ? 0 : 4)}/1M tokens`;
}

function modelAvailability(model: AIModelDetails, freeOnly: boolean) {
  return !freeOnly || model.costClass === 'free' || model.costClass === 'local';
}

export function AIProviderManager() {
  const setFreeOnlyMode = useStudioStore((state) => state.setFreeOnlyMode);
  const [view, setView] = useState<View>('providers');
  const [providers, setProviders] = useState<AIProviderSummary[]>([]);
  const [models, setModels] = useState<AIModelDetails[]>([]);
  const [preferences, setPreferences] = useState<AIProviderPreferences>({ freeOnly: true, agentModels: {} });
  const [analytics, setAnalytics] = useState<AIProviderAnalytics | null>(null);
  const [encryptionConfigured, setEncryptionConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [newProviderId, setNewProviderId] = useState('');
  const [draft, setDraft] = useState<ProviderDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<Record<string, string>>({});
  const [modelFilter, setModelFilter] = useState<'all' | 'free' | 'local' | 'paid' | 'unknown'>('all');

  const refresh = async (quiet = false) => {
    if (quiet) setRefreshing(true);
    else setLoading(true);
    try {
      const [providerData, modelData, savedPreferences, stats] = await Promise.all([
        studioApi.listAIProviders(),
        studioApi.listAIModels(),
        studioApi.getAIProviderPreferences(),
        studioApi.getAIProviderAnalytics(),
      ]);
      setProviders(providerData.providers);
      setModels(modelData);
      setEncryptionConfigured(providerData.encryptionConfigured);
      setPreferences(savedPreferences);
      setFreeOnlyMode(savedPreferences.freeOnly);
      setAnalytics(stats);
      setError('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Provider settings could not be loaded.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(true), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const configuredIds = useMemo(() => new Set(providers.filter((p) => p.configured).map((p) => p.id)), [providers]);
  const availableModels = useMemo(() => models
    .filter((model) => modelAvailability(model, preferences.freeOnly))
    .filter((model) => providers.find((provider) => provider.id === model.provider)?.allowProjectData),
  [models, preferences.freeOnly, providers]);
  const freeCount = models.filter((model) => model.costClass === 'free').length;
  const filteredModels = models.filter((model) => {
    if (modelFilter === 'all') return true;
    if (modelFilter === 'unknown') return model.costClass === 'unverified' || model.costClass === 'trial';
    return model.costClass === modelFilter;
  });

  function startEditing(provider: AIProviderSummary) {
    setEditingId(provider.id);
    setDraft({
      providerType: provider.id,
      apiKey: '',
      baseUrl: provider.baseUrl ?? '',
      manualModels: provider.manualModels.join('\n'),
      allowProjectData: provider.allowProjectData,
    });
    setNotice('');
    setError('');
  }

  function startAdding() {
    const first = providers.find((provider) => provider.id === newProviderId) ??
      providers.find((provider) => !configuredIds.has(provider.id));
    if (!first || configuredIds.has(first.id)) {
      setError('Choose an unconfigured provider from the list first.');
      return;
    }
    setEditingId(first.id);
    setDraft({
      providerType: first.id,
      apiKey: '',
      baseUrl: first.baseUrl ?? '',
      manualModels: '',
      allowProjectData: Boolean(first.local),
    });
    setNotice('');
    setError('');
    setView('providers');
  }

  async function saveProvider() {
    if (!draft || !editingId) return;
    if (draft.allowProjectData && !providers.find((provider) => provider.id === editingId)?.allowProjectData &&
        !window.confirm('This hosted provider may receive your prompts, source files, and project context. Continue and authorize it?')) {
      return;
    }
    setSaving(true);
    setError('');
    try {
      await studioApi.saveAIProvider(editingId, {
        providerType: draft.providerType,
        apiKey: draft.apiKey.trim() || undefined,
        baseUrl: draft.baseUrl.trim() || undefined,
        manualModels: draft.manualModels.split(/\r?\n/).map((model) => model.trim()).filter(Boolean),
        allowProjectData: draft.allowProjectData,
      });
      setEditingId(null);
      setDraft(null);
      setNotice('Provider settings saved. Credentials remain encrypted on the server.');
      await refresh(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Provider settings could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  async function removeProvider(provider: AIProviderSummary) {
    if (!provider.managedSettings) return;
    const message = provider.credentialSource === 'environment'
      ? `Remove ${provider.name}'s saved settings and project-data authorization? Its environment key will remain configured.`
      : `Remove ${provider.name} and its encrypted API key from this account?`;
    if (!window.confirm(message)) return;
    setError('');
    try {
      await studioApi.removeAIProvider(provider.id);
      setNotice(`${provider.name} was removed.`);
      await refresh(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Provider could not be removed.');
    }
  }

  async function testProvider(provider: AIProviderSummary) {
    setTestingId(provider.id);
    setError('');
    setTestResult((current) => ({ ...current, [provider.id]: '' }));
    try {
      const result = await studioApi.testAIProvider(provider.id);
      setTestResult((current) => ({
        ...current,
        [provider.id]: `Verified · ${result.modelCount} models discovered`,
      }));
      await refresh(true);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'Connection test failed.';
      setTestResult((current) => ({ ...current, [provider.id]: message }));
    } finally {
      setTestingId(null);
    }
  }

  async function updatePreferences(next: AIProviderPreferences) {
    if (next.freeOnly === preferences.freeOnly &&
        JSON.stringify(next.agentModels) === JSON.stringify(preferences.agentModels)) return;
    const disablingFree = preferences.freeOnly && !next.freeOnly;
    if (disablingFree && !window.confirm(
      'Free Only Mode blocks unknown and paid pricing. Disabling it may allow billable model requests. Continue?'
    )) return;
    try {
      const saved = await studioApi.saveAIProviderPreferences(next, !next.freeOnly);
      setPreferences(saved);
      setFreeOnlyMode(saved.freeOnly);
      setNotice(saved.freeOnly
        ? 'Free Only Mode is on. Only provider-verified zero-cost and local models can be routed.'
        : 'Paid and price-unverified models may be used. You will be asked to confirm before each generation run.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'AI preferences could not be saved.');
    }
  }

  if (loading) {
    return (
      <Card className="p-6 flex items-center gap-3 text-sm text-slate-600 dark:text-slate-300" role="status">
        <RefreshCw className="w-4 h-4 animate-spin" /> Loading provider catalog and usage…
      </Card>
    );
  }

  return (
    <section className="space-y-5" aria-label="AI provider manager">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">AI providers</h2>
          <p className="mt-1 max-w-3xl text-sm text-slate-600 dark:text-slate-400">
            Connect hosted APIs or local inference. Keys stay server-side; model cost is treated as unknown until verified.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void refresh(true)} disabled={refreshing}>
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
        </Button>
      </div>

      {error && <div role="alert" className="rounded-md border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">{error}</div>}
      {notice && <div role="status" className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300">{notice}</div>}

      <Card className={`flex flex-wrap items-center justify-between gap-4 px-4 py-3 ${preferences.freeOnly ? 'border-emerald-500/40' : 'border-amber-500/40'}`}>
        <div className="flex items-start gap-3">
          <ShieldCheck className={`mt-0.5 h-4 w-4 ${preferences.freeOnly ? 'text-emerald-500' : 'text-amber-500'}`} />
          <div>
            <h3 className="text-sm font-semibold">Free Only Mode</h3>
            <p className="mt-0.5 max-w-2xl text-xs text-slate-600 dark:text-slate-400">
              {preferences.freeOnly
                ? 'On · only provider-verified zero-cost and local models can be selected. Unknown prices are blocked.'
                : 'Off · paid or unverified models may be used. Each generation will require cost confirmation.'}
            </p>
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            checked={preferences.freeOnly}
            onChange={(event) => void updatePreferences({ ...preferences, freeOnly: event.target.checked })}
            className="h-4 w-4 accent-emerald-600 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
          />
          {preferences.freeOnly ? 'Enabled' : 'Allow paid models'}
        </label>
      </Card>

      {!encryptionConfigured && (
        <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
          <KeyRound className="mt-0.5 h-4 w-4 shrink-0" />
          Set <code className="font-mono">STUDIO_PROVIDER_ENCRYPTION_KEY</code> (32+ characters) on the server before saving UI-managed API keys.
        </div>
      )}

      <div className="flex gap-1 overflow-x-auto border-b border-slate-200 dark:border-slate-800" role="tablist" aria-label="Provider sections">
        {([
          ['providers', 'Providers'],
          ['models', `Models · ${models.length}`],
          ['routing', 'Agent routing'],
          ['analytics', 'Usage & health'],
        ] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={view === id} onClick={() => setView(id)}
            className={`border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-blue-500 ${view === id ? 'border-blue-500 text-blue-600 dark:text-blue-400' : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'}`}>
            {label}
          </button>
        ))}
      </div>

      {view === 'providers' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {providers.filter((provider) => provider.configured).length} connected · Hosted providers require explicit project-data authorization.
            </p>
            <div className="flex items-center gap-2">
              <select aria-label="Provider to add" value={newProviderId || providers.find((provider) => !configuredIds.has(provider.id))?.id || ''}
                onChange={(event) => setNewProviderId(event.target.value)}
                className="h-8 max-w-56 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100">
                {providers.filter((provider) => !configuredIds.has(provider.id)).map((provider) =>
                  <option key={provider.id} value={provider.id}>{provider.name}</option>)}
              </select>
              <Button size="sm" onClick={startAdding} disabled={providers.every((provider) => configuredIds.has(provider.id))}>
                <Plus className="h-3.5 w-3.5" /> Add provider
              </Button>
            </div>
          </div>

          {draft && editingId && (
            <Card className="space-y-4 p-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="font-semibold">{providers.find((provider) => provider.id === editingId)?.name ?? 'Configure provider'}</h3>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Only connection metadata and encrypted credentials are persisted; API keys are never returned to the browser.</p>
                </div>
                <Button variant="ghost" size="sm" onClick={() => { setEditingId(null); setDraft(null); }}>Cancel</Button>
              </div>
              {providers.find((provider) => provider.id === editingId)?.requiresApiKey && (
                <label className="block space-y-1.5 text-xs font-medium">
                  API key
                  <Input
                    type="password"
                    autoComplete="new-password"
                    value={draft.apiKey}
                    onChange={(event) => setDraft({ ...draft, apiKey: event.target.value })}
                    placeholder={providers.find((provider) => provider.id === editingId)?.hasCredential ? 'Key saved · leave blank to keep it' : 'Enter provider API key'}
                    disabled={!encryptionConfigured}
                  />
                </label>
              )}
              {(providers.find((provider) => provider.id === editingId)?.requiresCustomUrl ||
                providers.find((provider) => provider.id === editingId)?.baseUrl) && (
                <label className="block space-y-1.5 text-xs font-medium">
                  Base URL
                  <Input value={draft.baseUrl} onChange={(event) => setDraft({ ...draft, baseUrl: event.target.value })}
                    placeholder="https://provider.example/v1" />
                  <span className="block text-[11px] font-normal text-slate-500 dark:text-slate-400">
                    Hosted endpoints must use HTTPS and resolve to public addresses. Local inference accepts loopback HTTP only.
                  </span>
                </label>
              )}
              <label className="block space-y-1.5 text-xs font-medium">
                Manual model IDs <span className="font-normal text-slate-500">(one per line; kept unverified)</span>
                <Textarea rows={3} value={draft.manualModels} onChange={(event) => setDraft({ ...draft, manualModels: event.target.value })}
                  placeholder={'provider/model-id'} className="font-mono text-xs" />
              </label>
              {!providers.find((provider) => provider.id === editingId)?.local && (
                <label className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300">
                  <input type="checkbox" checked={draft.allowProjectData}
                    onChange={(event) => setDraft({ ...draft, allowProjectData: event.target.checked })}
                    className="mt-0.5 h-4 w-4 accent-blue-600 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-blue-500" />
                  <span>Authorize this hosted provider to receive project prompts, source files, and context for generation.</span>
                </label>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" onClick={() => void saveProvider()} disabled={saving}>
                  {saving ? 'Saving…' : 'Save provider'}
                </Button>
                {providers.find((provider) => provider.id === editingId)?.configured && (
                  <Button variant="outline" size="sm" onClick={() => {
                    const provider = providers.find((item) => item.id === editingId);
                    if (provider) void testProvider(provider);
                  }} disabled={testingId === editingId}>
                    <Wifi className="h-3.5 w-3.5" /> {testingId === editingId ? 'Testing…' : 'Test connection'}
                  </Button>
                )}
                {testResult[editingId] && <span role="status" className="text-xs text-slate-600 dark:text-slate-300">{testResult[editingId]}</span>}
              </div>
            </Card>
          )}

          <div className="divide-y divide-slate-200 dark:divide-slate-800 border-y border-slate-200 dark:border-slate-800">
            {providers.map((provider) => (
              <div key={provider.id} className="grid gap-3 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold">{provider.name}</h3>
                    <Badge variant={provider.health.state === 'healthy' ? 'success' : provider.configured ? 'warning' : 'default'}>
                      {provider.configured ? provider.health.state : 'Not configured'}
                    </Badge>
                    {provider.local && <Badge variant="info">Local</Badge>}
                    {provider.credentialSource === 'environment' && <Badge>Environment key</Badge>}
                    {provider.allowProjectData && !provider.local && <Badge variant="success">Data authorized</Badge>}
                    {provider.configured && !provider.allowProjectData && !provider.local && <Badge variant="warning">Data not authorized</Badge>}
                  </div>
                  <p className="mt-1 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {provider.baseUrl || (provider.id === 'gemini' ? 'Google Generative Language API' : 'Endpoint required')}
                  </p>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                    {provider.health.latencyMs ? `${(provider.health.latencyMs / 1000).toFixed(1)}s recent response` : 'No response measurement'}
                    {provider.manualModels.length ? ` · ${provider.manualModels.length} manual model IDs` : ''}
                    {testResult[provider.id] ? ` · ${testResult[provider.id]}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {provider.configured && (
                    <Button variant="outline" size="sm" onClick={() => void testProvider(provider)} disabled={testingId === provider.id}>
                      <Wifi className="h-3.5 w-3.5" /> {testingId === provider.id ? 'Testing…' : 'Test'}
                    </Button>
                  )}
                  <Button variant="secondary" size="sm" onClick={() => startEditing(provider)}>
                    {provider.configured ? 'Edit' : 'Configure'}
                  </Button>
                  {provider.managedSettings && (
                    <Button variant="danger" size="sm" aria-label={`Remove ${provider.name}`} onClick={() => void removeProvider(provider)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {view === 'models' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Discovery uses provider catalogs when available. Manual IDs and missing prices are never represented as verified.
            </p>
            <select aria-label="Filter model pricing" value={modelFilter} onChange={(event) => setModelFilter(event.target.value as typeof modelFilter)}
              className="h-9 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100">
              <option value="all">All pricing classes</option><option value="free">Verified free</option>
              <option value="local">Local</option><option value="paid">Paid</option><option value="unknown">Trial / unknown</option>
            </select>
          </div>
          {filteredModels.length === 0 ? (
            <Card className="p-8 text-center">
              <Database className="mx-auto h-5 w-5 text-slate-400" />
              <p className="mt-2 text-sm font-medium">No discovered models match this filter.</p>
              <p className="mt-1 text-xs text-slate-500">Configure a provider and authorize it for project data, or choose another pricing filter.</p>
            </Card>
          ) : (
            <div className="overflow-x-auto border-y border-slate-200 dark:border-slate-800">
              <table className="w-full min-w-205 border-collapse text-left text-xs">
                <thead className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  <tr>{['Model', 'Provider', 'Cost status', 'Context', 'Capabilities', 'Price / 1M tokens'].map((heading) => <th key={heading} className="py-2 pr-4 font-medium">{heading}</th>)}</tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {filteredModels.map((model) => (
                    <tr key={model.spec}>
                      <td className="py-3 pr-4">
                        <div className="font-mono text-slate-900 dark:text-slate-100">{model.id}</div>
                        {model.catalogSource === 'manual' && <span className="text-[10px] text-amber-700 dark:text-amber-300">Manual ID · not provider-verified</span>}
                      </td>
                      <td className="py-3 pr-4">{providers.find((provider) => provider.id === model.provider)?.name ?? model.provider}</td>
                      <td className="py-3 pr-4"><Badge variant={model.costClass === 'free' || model.costClass === 'local' ? 'success' : model.costClass === 'paid' ? 'warning' : 'default'}>{costLabels[model.costClass]}</Badge></td>
                      <td className="py-3 pr-4 tabular-nums">{model.contextWindow ? model.contextWindow.toLocaleString() : 'Unknown'}</td>
                      <td className="py-3 pr-4 text-slate-600 dark:text-slate-400">
                        {[model.vision && 'Vision', model.structured && 'JSON', model.toolCalling && 'Tools', model.streaming && 'Streaming'].filter(Boolean).join(' · ') || 'Not reported'}
                      </td>
                      <td className="py-3 pr-4 tabular-nums text-slate-600 dark:text-slate-400">
                        {model.price ? `${pricePerMillion(model.price.input)} in · ${pricePerMillion(model.price.output)} out` : 'Unavailable'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {view === 'routing' && (
        <div className="space-y-4">
          <div>
            <h3 className="text-sm font-semibold">Per-agent model preferences</h3>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">Auto keeps the existing capability-aware router. Assignments below are preferences; they still must meet stage capability, pricing, and data-authorization rules.</p>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800 border-y border-slate-200 dark:border-slate-800">
            {agentRoles.map(([id, label, stages]) => (
              <label key={id} className="grid gap-2 py-3 sm:grid-cols-[minmax(190px,0.7fr)_minmax(260px,1fr)] sm:items-center">
                <span>
                  <span className="block text-sm font-medium">{label}</span>
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400">{stages}</span>
                </span>
                <select value={preferences.agentModels[id] ?? 'auto'}
                  onChange={(event) => void updatePreferences({
                    ...preferences,
                    agentModels: { ...preferences.agentModels, [id]: event.target.value },
                  })}
                  className="h-9 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100">
                  <option value="auto">Auto · choose eligible model</option>
                  {availableModels.map((model) => <option key={model.spec} value={model.spec}>{model.provider} · {model.id} · {costLabels[model.costClass]}</option>)}
                </select>
              </label>
            ))}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">Database, Security, and Documentation are saved as role preferences for future specialized graph nodes; those separate agents are not yet invoked by the current five-agent graph.</p>
        </div>
      )}

      {view === 'analytics' && (
        <div className="space-y-5">
          {!analytics || analytics.requests === 0 ? (
            <Card className="p-6">
              <div className="flex items-center gap-2"><Activity className="h-4 w-4 text-blue-500" /><h3 className="text-sm font-semibold">No provider requests recorded in this server session</h3></div>
              <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">Counters begin after a model call completes or fails. Provider quotas are shown as unavailable unless an API reports them.</p>
            </Card>
          ) : (
            <>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-4 border-y border-slate-200 py-4 dark:border-slate-800 sm:grid-cols-4">
                {[
                  ['Requests', analytics.requests.toLocaleString()],
                  ['Succeeded', analytics.successes.toLocaleString()],
                  ['Failed / 429', `${analytics.failures.toLocaleString()} / ${analytics.rateLimitErrors.toLocaleString()}`],
                  ['Fallbacks', analytics.fallbackEvents.toLocaleString()],
                  ['Tokens', (analytics.inputTokens + analytics.outputTokens).toLocaleString()],
                  ['Actual cost', `$${analytics.actualCostUsd.toFixed(5)}`],
                  ['Estimated cost', `$${analytics.estimatedCostUsd.toFixed(5)}`],
                  ['Quota remaining', 'Unavailable from providers'],
                ].map(([label, value]) => <div key={label}><dt className="text-xs text-slate-500 dark:text-slate-400">{label}</dt><dd className="mt-1 text-base font-semibold tabular-nums">{value}</dd></div>)}
              </dl>
              <div className="overflow-x-auto border-y border-slate-200 dark:border-slate-800">
                <table className="w-full min-w-175 text-left text-xs">
                  <thead className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400"><tr>{['Provider', 'Requests', 'Success / fail', '429s', 'Fallbacks', 'Avg. response', 'Actual / estimated'].map((label) => <th key={label} className="py-2 pr-4 font-medium">{label}</th>)}</tr></thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {analytics.providers.map((provider) => <tr key={provider.providerId}>
                      <td className="py-3 pr-4 font-medium">{providers.find((item) => item.id === provider.providerId)?.name ?? provider.providerId}</td>
                      <td className="py-3 pr-4 tabular-nums">{provider.requests}</td><td className="py-3 pr-4 tabular-nums">{provider.successes} / {provider.failures}</td>
                      <td className="py-3 pr-4 tabular-nums">{provider.rateLimitErrors}</td><td className="py-3 pr-4 tabular-nums">{provider.fallbackEvents}</td>
                      <td className="py-3 pr-4 tabular-nums">{(provider.averageResponseMs / 1000).toFixed(1)}s</td>
                      <td className="py-3 pr-4 tabular-nums">${provider.actualCostUsd.toFixed(5)} / ${provider.estimatedCostUsd.toFixed(5)}</td>
                    </tr>)}
                  </tbody>
                </table>
              </div>
              <section>
                <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold"><CircleAlert className="h-4 w-4 text-amber-500" /> Recent provider errors</h3>
                {analytics.errors.length === 0 ? <p className="text-xs text-slate-500">No errors recorded.</p> : (
                  <div className="max-h-64 space-y-2 overflow-auto">
                    {analytics.errors.map((item, index) => <div key={`${item.timestamp}-${index}`} className="grid gap-1 border-b border-slate-200 py-2 text-xs dark:border-slate-800 sm:grid-cols-[130px_minmax(0,1fr)]">
                      <span className="font-mono text-slate-500">{item.timestamp.slice(11, 19)} · {item.status ?? 'error'}</span>
                      <span><strong>{item.providerId} / {item.modelId}</strong> — {item.message}</span>
                    </div>)}
                  </div>
                )}
              </section>
            </>
          )}
          <p className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400"><Cpu className="h-3.5 w-3.5" /> Analytics are account-scoped, memory-only, and reset when the server restarts.</p>
        </div>
      )}
    </section>
  );
}
