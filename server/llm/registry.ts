import { GeminiProvider } from './gemini.js';
import { AnthropicProvider } from './httpProviders.js';
import { NvidiaProvider } from './nvidia.js';
import type { CompletionRequest, CompletionResult, LLMProvider } from './provider.js';
import { PROVIDER_CATALOG, getProviderDefinition } from './catalog.js';
import { decryptProviderKey } from './credentials.js';
import { CohereProvider } from './cohere.js';
import { OpenAICompatibleProvider } from './openaiCompatible.js';
import { getProviderCredential, listProviderCredentialIds } from './providerConfigStore.js';
import { studioAccount } from '../access.js';

const providers = new Map<string, LLMProvider>();
const configuredProviders = new Map<string, { signature: string; provider: LLMProvider }>();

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
  if (openai) providers.set('openai', new OpenAICompatibleProvider({
    id: 'openai', apiKey: openai, baseUrl: 'https://api.openai.com/v1', trustedBuiltIn: true,
  }));
  if (anthropic) providers.set('anthropic', new AnthropicProvider(anthropic));
  if (openrouter) providers.set('openrouter', new OpenAICompatibleProvider({
    id: 'openrouter', apiKey: openrouter, baseUrl: 'https://openrouter.ai/api/v1', trustedBuiltIn: true,
  }));

  if (providers.size === 0 && !options?.allowEmpty) {
    throw new Error('Configure at least one model provider in .env');
  }
}

export function getProvider(id: string): LLMProvider {
  const stored = getProviderCredential(id);
  if (stored) {
    const definition = getProviderDefinition(stored.providerType);
    if (!definition) throw new Error(`Unknown provider type "${stored.providerType}"`);
    const apiKey = stored.encryptedApiKey ? decryptProviderKey(stored.encryptedApiKey) : undefined;
    const baseUrl = stored.baseUrl || definition.baseUrl;
    if (!baseUrl) throw new Error(`Provider "${id}" requires a configured endpoint URL`);
    if (definition.requiresApiKey && !apiKey) {
      const environmentProvider = providers.get(id);
      if (environmentProvider && baseUrl === definition.baseUrl) return environmentProvider;
      throw new Error(`Provider "${id}" requires an API key`);
    }
    const signature = JSON.stringify([studioAccount.getStore() ?? '', stored.updatedAt, baseUrl]);
    const cached = configuredProviders.get(id);
    if (cached?.signature === signature) return cached.provider;
    let provider: LLMProvider;
    switch (definition.driver) {
      case 'gemini':
        provider = new GeminiProvider(apiKey!);
        break;
      case 'nvidia':
        provider = new NvidiaProvider(apiKey!, baseUrl);
        break;
      case 'cohere':
        provider = new CohereProvider(apiKey!, baseUrl);
        break;
      case 'anthropic':
        provider = new AnthropicProvider(apiKey!);
        break;
      case 'openai-compatible':
        provider = new OpenAICompatibleProvider({
          id,
          apiKey,
          baseUrl,
          local: definition.local,
          trustedBuiltIn: baseUrl === definition.baseUrl,
          manualModels: stored.manualModels,
        });
        break;
    }
    configuredProviders.set(id, { signature, provider });
    return provider;
  }
  const p = providers.get(id);
  if (!p) throw new Error(`Provider "${id}" is not configured`);
  return p;
}

export function hasProvider(id: string): boolean {
  return providers.has(id) || listProviderCredentialIds().includes(id);
}

export function hasEnvironmentProvider(id: string): boolean {
  return providers.has(id);
}

export function listProviderIds(): string[] {
  return [...new Set([...providers.keys(), ...listProviderCredentialIds()])];
}

export function getProviderAuthorization(id: string): { configured: boolean; allowProjectData: boolean; local: boolean } {
  const stored = getProviderCredential(id);
  if (stored) {
    const definition = getProviderDefinition(stored.providerType);
    return {
      configured: true,
      allowProjectData: Boolean(stored.allowProjectData) || Boolean(definition?.local),
      local: Boolean(definition?.local),
    };
  }
  const definition = getProviderDefinition(id);
  const configured = providers.has(id);
  return {
    configured,
    allowProjectData: Boolean(definition?.local),
    local: Boolean(definition?.local),
  };
}

export function getProviderConfiguration(id: string) {
  const stored = getProviderCredential(id);
  if (stored) return { ...stored, source: 'managed' as const };
  return providers.has(id) ? { source: 'environment' as const } : undefined;
}

export function listProviderDefinitions() {
  return PROVIDER_CATALOG;
}

export { getProviderDefinition };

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
