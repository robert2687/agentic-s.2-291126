export type ProviderDriver = 'openai-compatible' | 'gemini' | 'nvidia' | 'cohere' | 'anthropic';

export interface ProviderDefinition {
  id: string;
  name: string;
  driver: ProviderDriver;
  baseUrl?: string;
  local?: boolean;
  requiresApiKey: boolean;
  requiresCustomUrl?: boolean;
  notes?: string;
}

export const PROVIDER_CATALOG: ProviderDefinition[] = [
  { id: 'openai', name: 'OpenAI', driver: 'openai-compatible', baseUrl: 'https://api.openai.com/v1', requiresApiKey: true },
  { id: 'anthropic', name: 'Anthropic', driver: 'anthropic', baseUrl: 'https://api.anthropic.com', requiresApiKey: true },
  { id: 'groq', name: 'Groq', driver: 'openai-compatible', baseUrl: 'https://api.groq.com/openai/v1', requiresApiKey: true },
  { id: 'openrouter', name: 'OpenRouter', driver: 'openai-compatible', baseUrl: 'https://openrouter.ai/api/v1', requiresApiKey: true },
  { id: 'gemini', name: 'Google Gemini', driver: 'gemini', requiresApiKey: true },
  { id: 'sambanova', name: 'SambaNova Cloud', driver: 'openai-compatible', baseUrl: 'https://api.sambanova.ai/v1', requiresApiKey: true },
  { id: 'nvidia', name: 'NVIDIA NIM', driver: 'nvidia', baseUrl: 'https://integrate.api.nvidia.com/v1', requiresApiKey: true },
  { id: 'cloudflare', name: 'Cloudflare Workers AI', driver: 'openai-compatible', requiresApiKey: true, requiresCustomUrl: true, notes: 'Enter the account-scoped Workers AI OpenAI-compatible URL.' },
  { id: 'cohere', name: 'Cohere', driver: 'cohere', baseUrl: 'https://api.cohere.com', requiresApiKey: true },
  { id: 'cerebras', name: 'Cerebras', driver: 'openai-compatible', baseUrl: 'https://api.cerebras.ai/v1', requiresApiKey: true },
  { id: 'siliconflow', name: 'SiliconFlow', driver: 'openai-compatible', baseUrl: 'https://api.siliconflow.com/v1', requiresApiKey: true },
  { id: 'opencode-zen', name: 'OpenCode Zen', driver: 'openai-compatible', baseUrl: 'https://opencode.ai/zen/v1', requiresApiKey: true },
  { id: 'kilo-gateway', name: 'Kilo Gateway', driver: 'openai-compatible', baseUrl: 'https://api.kilo.ai/api/gateway', requiresApiKey: true },
  { id: 'zai', name: 'Z.AI', driver: 'openai-compatible', baseUrl: 'https://api.z.ai/api/paas/v4', requiresApiKey: true },
  { id: 'nous-research', name: 'Nous Research', driver: 'openai-compatible', baseUrl: 'https://inference-api.nousresearch.com/v1', requiresApiKey: true },
  { id: 'hyperbolic', name: 'Hyperbolic', driver: 'openai-compatible', baseUrl: 'https://api.hyperbolic.xyz/v1', requiresApiKey: true },
  { id: 'ovhcloud', name: 'OVHcloud AI Endpoints', driver: 'openai-compatible', requiresApiKey: true, requiresCustomUrl: true, notes: 'Set the endpoint URL supplied by your OVHcloud AI deployment.' },
  { id: 'vercel-ai-gateway', name: 'Vercel AI Gateway', driver: 'openai-compatible', baseUrl: 'https://ai-gateway.vercel.sh/v1', requiresApiKey: true },
  { id: 'ollama', name: 'Ollama', driver: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1', local: true, requiresApiKey: false },
  { id: 'lm-studio', name: 'LM Studio', driver: 'openai-compatible', baseUrl: 'http://127.0.0.1:1234/v1', local: true, requiresApiKey: false },
  { id: 'custom-openai', name: 'Custom OpenAI-compatible', driver: 'openai-compatible', requiresApiKey: false, requiresCustomUrl: true },
];

export interface EncryptedProviderCredential {
  providerType: string;
  encryptedApiKey?: string;
  baseUrl?: string;
  manualModels: string[];
  allowProjectData: boolean;
  updatedAt: string;
}

export interface AIProviderPreferences {
  freeOnly: boolean;
  agentModels: Record<string, string>;
}

export interface ProviderCredentialProfile extends EncryptedProviderCredential {
  id: string;
}

export function getProviderDefinition(id: string): ProviderDefinition | undefined {
  return PROVIDER_CATALOG.find((provider) => provider.id === id);
}
