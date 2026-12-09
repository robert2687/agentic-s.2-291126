import { AsyncLocalStorage } from 'node:async_hooks';
import type { GenerationMode, GenerationStage } from '../../shared/quality.js';
import type { CompletionRequest, CompletionResult, ModelDetails } from './provider.js';
import { completeWith, getProvider, listProviderIds, parseModelSpec } from './registry.js';
import { getProviderAuthorization } from './registry.js';
import { getAIProviderPreferences } from './providerConfigStore.js';
import { recordProviderFailure, recordProviderSuccess } from './analytics.js';

type Role = 'reasoning' | 'design' | 'coding' | 'structured' | 'vision';
type Tier = 0 | 1 | 2;
type ConfiguredModel = { tier: Tier; roles: Role[] };
type Model = ModelDetails & ConfiguredModel & { provider: string; spec: string };
type RouteEvent = {
  model?: string; provider?: string; attempt?: number; durationMs?: number;
  status: 'running' | 'done' | 'error'; message: string;
};
type RoutingStage = { mode: GenerationMode; stage: GenerationStage; report: (event: RouteEvent) => void; preferred?: string; failed: Set<string>; costConsent?: boolean; plannerDeadline?: number };
export const routingStage = new AsyncLocalStorage<RoutingStage>();

const stageRoles: Record<GenerationStage, Role> = {
  planner: 'reasoning', designer: 'design', architect: 'reasoning', components: 'structured',
  backend: 'coding', coder: 'coding', validator: 'structured', patcher: 'coding',
  'functional-qa': 'reasoning', 'visual-qa': 'vision', optimization: 'coding',
};

const allRoles: Role[] = ['reasoning', 'design', 'coding', 'structured', 'vision'];
const textRoles: Role[] = ['reasoning', 'design', 'coding', 'structured'];
function classify(provider: string, raw: ModelDetails): ConfiguredModel {
  const name = raw.id.toLowerCase();
  if (/(embed|rerank|tts|whisper|moderation|image-gen|^dall-e|^gpt-image|^sora|robotics|native-audio)/.test(name)) {
    return { tier: 0, roles: [] };
  }
  if (provider === 'nvidia') {
    if (/nemotron-3\.5-bolt/.test(name)) return { tier: 0, roles: textRoles };
    if (/nemotron-3\.5-lightning/.test(name)) return { tier: 1, roles: textRoles };
    if (/kimi-k|super-vl|gemma-4.*it/.test(name)) return { tier: 2, roles: allRoles };
    if (/step-5|nemotron.*ultra|qwen.*coder/.test(name)) return { tier: 2, roles: textRoles };
    if (/nano-omni/.test(name)) return { tier: 1, roles: allRoles };
    return { tier: 0, roles: ['structured'] };
  }
  const flagship = /opus|fable|gemini.*pro|gpt-[56](?:\.[\d.]+)?(?:$|[-:]|\b)|gpt-4\.1|o[134](?:$|-)/.test(name);
  const mid = /sonnet|gemini.*flash|gpt-4o|devstral|deepseek|qwen.*coder|mistral-large/.test(name);
  const lightweight = /mini|nano|lite|haiku|bolt/.test(name);
  const vision = raw.vision ?? (provider === 'anthropic' ? /^claude-/.test(name) :
    provider === 'gemini' || (provider === 'openai' && /^gpt-(4o|4\.1|5|6)/.test(name)));
  const tier = lightweight ? 0 : flagship ? 2 : mid ? 1 : 0;
  return { tier, roles: vision ? allRoles : tier > 0 ? textRoles : ['structured'] };
}

const catalogs = new Map<string, { owner: object; expires: number; models: Model[] }>();
const loading = new Map<string, { owner: object; promise: Promise<Model[]> }>();
const health = new Map<string, { failures: number; unhealthyUntil: number; latency?: number; state: 'healthy' | 'unavailable' | 'degraded' }>();

function getConfiguration(): { models: Record<string, ConfiguredModel>; priorities: Record<string, string[]> } {
  function json(name: string) {
    const value = process.env[name];
    const parsed: unknown = value ? JSON.parse(value) : {};
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${name} must be a JSON object`);
    return Object.entries(parsed);
  }
  const models: Record<string, ConfiguredModel> = Object.create(null);
  for (const [key, value] of json('STUDIO_MODEL_CAPABILITIES')) {
    if (!value || ![0, 1, 2].includes(value.tier) || !Array.isArray(value.roles) ||
      !value.roles.length || !value.roles.every((role: Role) => allRoles.includes(role))) {
      throw new Error(`Invalid model capability entry for ${key}`);
    }
    models[key] = value;
  }
  const priorities: Record<string, string[]> = Object.create(null);
  for (const [key, value] of json('STUDIO_MODEL_PRIORITIES')) {
    if (!Array.isArray(value) || !value.every((spec) => typeof spec === 'string' && spec.includes(':'))) {
      throw new Error(`Invalid model priority entry for ${key}`);
    }
    priorities[key] = value;
  }
  return { models, priorities };
}

export async function discoverModels() {
  const entries = await Promise.all(listProviderIds().map(async (provider) => {
    const owner = getProvider(provider);
    const cached = catalogs.get(provider);
    if (cached?.owner === owner && cached.expires > Date.now()) return [provider, cached.models] as const;
    const pending = loading.get(provider);
    if (pending?.owner === owner) return [provider, await pending.promise] as const;

    const promise = (async () => {
      try {
        const signal = AbortSignal.timeout(6000);
        const items: ModelDetails[] = owner.listModelDetails
          ? await owner.listModelDetails(signal)
          : ((await owner.listModels?.(signal)) ?? []).map((id) => ({ id }));
        const { models: overrides } = getConfiguration();
        const models = items.map((item) => {
          const spec = `${provider}:${item.id}`;
          const local = provider === 'ollama' || provider === 'lm-studio';
          const costClass = item.costClass ?? (local ? 'local' : item.price
            ? item.price.input === 0 && item.price.output === 0 ? 'free' : 'paid'
            : 'unverified');
          return {
            ...item,
            provider,
            spec,
            costClass,
            pricingVerified: item.pricingVerified ?? Boolean(item.price),
            ...(overrides[spec] ?? classify(provider, item)),
          };
        }).filter((model) => model.roles.length);
        catalogs.set(provider, { owner, expires: Date.now() + 5 * 60_000, models });
        if (!health.has(provider)) health.set(provider, { state: 'healthy', failures: 0, unhealthyUntil: 0 });
        return models;
      } catch {
        health.set(provider, { state: 'unavailable', failures: 0, unhealthyUntil: 0 });
        const models = cached?.owner === owner ? cached.models : [];
        catalogs.set(provider, { owner, expires: Date.now() + 15_000, models });
        return models;
      } finally {
        loading.delete(provider);
      }
    })();
    loading.set(provider, { owner, promise });
    return [provider, await promise] as const;
  }));
  return Object.fromEntries(entries);
}

export function providerHealth() {
  return Object.fromEntries(listProviderIds().map((id) => {
    const state = health.get(id);
    return [id, { state: state?.state ?? 'unknown', latencyMs: state?.latency }];
  }));
}

const preferred: Record<Role, RegExp> = {
  reasoning: /ultra|opus|gemini.*pro|step-5|gpt-5/,
  design: /gemini.*pro|sonnet|opus|kimi|super-vl/,
  coding: /codex|claude.*(opus|sonnet)|kimi|ultra|coder|gpt-5/,
  structured: /bolt|lightning|flash|gpt.*mini|haiku/,
  vision: /gemini.*pro|kimi|opus|sonnet|super-vl/,
};

const professionalPlannerAttemptMs = 45_000;
const professionalPlannerBudgetMs = 90_000;

function normalizeSpec(raw: string) {
  const { provider, model } = parseModelSpec(raw);
  return `${provider}:${model.replace(/^models\//, '')}`;
}

export async function routeCompletion(
  options: { model?: string; auto: boolean; hasImages: boolean; signal?: AbortSignal; avoid?: Set<string> },
  request: (model: Model) => Omit<CompletionRequest, 'model'>
): Promise<CompletionResult> {
  const stage = routingStage.getStore();
  if (!stage) throw new Error('Model routing requires a generation stage');
  options.signal?.throwIfAborted();
  const role = stageRoles[stage.stage];
  const requiredVision = options.hasImages || role === 'vision';
  const explicit = !options.auto && options.model ? normalizeSpec(options.model) : undefined;
  const preferences = getAIProviderPreferences();
  if (!preferences.freeOnly && !stage.costConsent) {
    throw new Error('Potentially billable model use requires explicit user confirmation.');
  }
  const concisePlanning = !explicit && stage.mode === 'professional' && stage.stage === 'planner';
  const rawTimeout = Number(process.env.STUDIO_MODEL_TIMEOUT_MS);
  const configuredTimeout = Number.isFinite(rawTimeout) && rawTimeout > 0 ? rawTimeout : 0;
  const plannerDeadline = concisePlanning && !(configuredTimeout > 0)
    ? (stage.plannerDeadline ??= Date.now() + professionalPlannerBudgetMs)
    : undefined;
  const configured = getConfiguration().priorities;
  const discovered = Object.values(await discoverModels()).flat();
  options.signal?.throwIfAborted();
  const priorities = [...(configured[`${stage.mode}.${stage.stage}`] ?? configured[stage.stage] ?? configured[role] ?? [])];
  const stageAgent: Partial<Record<GenerationStage, string>> = {
    planner: 'planning-agent',
    designer: 'frontend-developer-agent',
    architect: 'architect-agent',
    components: 'frontend-developer-agent',
    backend: 'backend-developer-agent',
    coder: 'frontend-developer-agent',
    patcher: 'debugging-agent',
    validator: 'testing-agent',
    'functional-qa': 'testing-agent',
    'visual-qa': 'code-review-agent',
    optimization: 'code-review-agent',
  };
  const agentModel = preferences.agentModels[stageAgent[stage.stage] ?? ''] ??
    preferences.agentModels[stage.stage] ?? stage.preferred;
  if (agentModel && agentModel !== 'auto') priorities.unshift(normalizeSpec(agentModel));
  const minTier = stage.mode === 'fast' ? 0 : 1;
  const ordered = discovered.filter((model) =>
    (!requiredVision || model.roles.includes('vision')) &&
    model.roles.includes(role) &&
    getProviderAuthorization(model.provider).allowProjectData &&
    (!preferences.freeOnly || model.costClass === 'free' || model.costClass === 'local') &&
    (explicit ? model.spec === explicit : model.tier >= minTier && !stage.failed.has(model.spec))
  ).sort((a, b) => {
    const priority = (model: Model) => priorities.includes(model.spec) ? priorities.indexOf(model.spec) : Infinity;
    const pa = priority(a);
    const pb = priority(b);
    if (pa !== pb) return pa - pb;
    const unhealthy = (model: Model) => (health.get(model.provider)?.unhealthyUntil ?? 0) > Date.now() ? 1 : 0;
    const tier = stage.mode === 'fast' || concisePlanning ? a.tier - b.tier : b.tier - a.tier;
    const slowPlanner = (model: Model) => concisePlanning && /step-5/.test(model.id) ? 1 : 0;
    return unhealthy(a) - unhealthy(b) || tier ||
      slowPlanner(a) - slowPlanner(b) ||
      Number(preferred[role].test(b.id)) - Number(preferred[role].test(a.id)) || a.spec.localeCompare(b.spec);
  });

  const fresh = ordered.filter((model) => !options.avoid?.has(model.spec));
  const ranked = !explicit && fresh.length ? fresh : ordered;
  if (!ranked.length) {
    throw new Error(explicit
      ? `Model ${explicit} was not discovered or does not meet the ${role}${requiredVision ? ' and vision' : ''} requirements.`
      : preferences.freeOnly
        ? `No verified zero-cost model meets the ${stage.mode} ${role}${requiredVision ? ' and vision' : ''} requirements. Models with unknown prices are blocked while Free Only Mode is enabled.`
        : `No discovered, authorized model meets the ${stage.mode} ${role}${requiredVision ? ' and vision' : ''} requirements. Check provider configuration, project-data authorization, and model priorities.`);
  }

  let failure: Error | undefined;
  const candidates = ranked.slice(0, stage.mode === 'premium' ? 4 : 3);
  for (const [index, model] of candidates.entries()) {
    if (stage.failed.has(model.spec) || (health.get(model.provider)?.unhealthyUntil ?? 0) > Date.now()) continue;
    const attempt = index + 1;
    const started = Date.now();
    const remaining = plannerDeadline === undefined ? Infinity : plannerDeadline - started;
    if (remaining <= 0) {
      throw new Error('No suitable model completed the planner stage: the 90-second planning budget was exhausted.');
    }
    const previous = health.get(model.provider);
    const base = configuredTimeout > 0 ? configuredTimeout : stage.mode === 'fast' ? 75_000 : 150_000;
    const timeoutMs = plannerDeadline !== undefined
      ? Math.min(professionalPlannerAttemptMs, remaining)
      : Math.round(Math.min(base * 2, Math.max(base, (previous?.latency ?? 0) * 2)));
    stage.report({ model: model.spec, provider: model.provider, attempt, status: 'running',
      message: failure ? `Trying ${model.spec} after ${failure.message}` : `Using ${model.spec}` });

    let chars = 0;
    let lastProgress = started;
    const timeout = AbortSignal.timeout(timeoutMs);
    try {
      const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
      const result = await completeWith(model.spec, {
        ...request(model), signal, timeoutMs, concisePlanning,
        onDelta: (delta) => {
          chars += delta.length;
          if (Date.now() - lastProgress < 8_000) return;
          lastProgress = Date.now();
          stage.report({ model: model.spec, provider: model.provider, attempt, status: 'running',
            message: `Received ${chars.toLocaleString()} response characters`, durationMs: Date.now() - started });
        },
      });
      const durationMs = Date.now() - started;
      health.set(model.provider, { state: 'healthy', failures: 0, unhealthyUntil: 0,
        latency: previous?.latency ? (previous.latency + durationMs) / 2 : durationMs });
      if (result.usage && model.price && result.usage.reportedCostUsd === undefined) {
        result.usage.estimatedCostUsd = result.usage.inputTokens * model.price.input +
          result.usage.outputTokens * model.price.output;
      }
      recordProviderSuccess(model.provider, model.id, durationMs, result.usage, index > 0);
      stage.report({ model: model.spec, provider: model.provider, attempt, durationMs, status: 'running',
        message: `Response received in ${(durationMs / 1000).toFixed(1)}s` });
      return { ...result, routedModel: model.spec };
    } catch (error) {
      options.signal?.throwIfAborted();
      failure = timeout.aborted ? new Error(`Timed out after ${Math.round(timeoutMs / 1000)} seconds`) :
        error instanceof Error ? error : new Error(String(error));
      const failures = (previous?.failures ?? 0) + 1;
      const retryAfterMs = (failure as Error & { retryAfterMs?: number }).retryAfterMs;
      const rateLimited = (failure as Error & { status?: number }).status === 429;
      health.set(model.provider, { state: 'degraded', failures,
        unhealthyUntil: retryAfterMs !== undefined ? Date.now() + retryAfterMs :
          rateLimited ? Date.now() + 60_000 : failures >= 2 ? Date.now() + 60_000 : 0,
        latency: previous?.latency });
      stage.failed.add(model.spec);
      recordProviderFailure(model.provider, model.id, Date.now() - started, failure, index > 0);
      if (rateLimited) {
        for (const candidate of candidates) {
          if (candidate.provider === model.provider) stage.failed.add(candidate.spec);
        }
      }
      stage.report({ model: model.spec, provider: model.provider, attempt, status: explicit ? 'error' : 'running',
        durationMs: Date.now() - started, message: `${model.spec} failed: ${failure.message.slice(0, 240)}` });
      if (explicit) throw failure;
    }
  }
  throw new Error(`No suitable model completed the ${stage.stage} stage: ${failure?.message ?? 'unknown failure'}`);
}
