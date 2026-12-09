import { GeminiProvider } from './gemini.js';
import { AnthropicProvider, ChatApiProvider } from './httpProviders.js';
import { NvidiaProvider } from './nvidia.js';
import type { CompletionRequest, CompletionResult, LLMProvider } from './provider.js';

const providers = new Map<string, LLMProvider>();

export function getEnvironmentValue(
  name: string,
  env: NodeJS.ProcessEnv = process.env
): string | undefined {
  const visited = new Set<string>();
  let currentName = name;

  while (!visited.has(currentName)) {
    visited.add(currentName);
    const value = env[currentName]?.trim();
    if (!value) return undefined;
    const reference = value.match(/^process\.env\.([A-Za-z_][A-Za-z0-9_]*)$/);
    if (!reference) return value;
    currentName = reference[1];
  }

  return undefined;
}

function cleanKey(val?: string): string | undefined {
  const trimmed = val?.trim();
  if (!trimmed || trimmed === 'MY_GEMINI_API_KEY') return undefined;
  return trimmed;
}

/** Register only the providers whose keys are present. */
export function initProviders(
  env: NodeJS.ProcessEnv,
  options?: { allowEmpty?: boolean }
): void {
  providers.clear();
  const geminiKey = cleanKey(env.GEMINI_API_KEY);
  const nvidiaKey =
    cleanKey(getEnvironmentValue('NVIDIA_API_KEY_2', env)) ??
    cleanKey(getEnvironmentValue('NVIDIA_API_KEY', env));

  if (geminiKey) providers.set('gemini', new GeminiProvider(geminiKey));
  if (nvidiaKey) providers.set('nvidia', new NvidiaProvider(nvidiaKey));

  const openai = cleanKey(env.OPENAI_API_KEY);
  const anthropic = cleanKey(env.ANTHROPIC_API_KEY);
  const openrouter = cleanKey(env.OPENROUTER_API_KEY);
  if (openai) providers.set('openai', new ChatApiProvider('openai', openai));
  if (anthropic) providers.set('anthropic', new AnthropicProvider(anthropic));
  if (openrouter) providers.set('openrouter', new ChatApiProvider('openrouter', openrouter));

  if (providers.size === 0 && !options?.allowEmpty) {
    throw new Error('Configure at least one model provider in .env');
  }
}

export function getProvider(id: string): LLMProvider {
  const p = providers.get(id);
  if (!p) throw new Error(`Provider "${id}" is not configured`);
  return p;
}

export function hasProvider(id: string): boolean {
  return providers.has(id);
}

export function listProviderIds(): string[] {
  return [...providers.keys()];
}

/** Splits "nvidia:moonshotai/kimi-k3.1-pro" at the FIRST colon, or routes bare "org/model" NIM IDs to nvidia. */
export function parseModelSpec(spec: string): { provider: string; model: string } {
  const i = spec.indexOf(':');
  if (i < 1) {
    if (spec.includes('/') && !spec.startsWith('models/')) {
      return { provider: 'nvidia', model: spec };
    }
    // Allow bare Gemini model IDs (e.g. "gemini-4-hydrogen") for backward compatibility
    return { provider: 'gemini', model: spec };
  }
  return { provider: spec.slice(0, i), model: spec.slice(i + 1) };
}

export function completeWith(
  spec: string,
  req: Omit<CompletionRequest, 'model'>
): Promise<CompletionResult> {
  const { provider, model } = parseModelSpec(spec);
  return getProvider(provider).complete({ ...req, model });
}
