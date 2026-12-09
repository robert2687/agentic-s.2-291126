export interface ImagePart {
  mimeType: string;
  data: string; // base64 without the data: prefix
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
  images?: ImagePart[]; // only user messages, only for vision-capable models
}

export interface CompletionRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
  concisePlanning?: boolean;
  onDelta?: (text: string) => void;
  responseMimeType?: 'application/json' | 'text/plain';
  responseSchema?: Record<string, unknown>;
}

export interface CompletionUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd?: number;
  reportedCostUsd?: number;
}

export interface CompletionResult {
  text: string;
  routedModel?: string;
  usage?: CompletionUsage;
}

export interface ModelDetails {
  id: string;
  vision?: boolean;
  structured?: boolean;
  toolCalling?: boolean;
  streaming?: boolean;
  contextWindow?: number;
  price?: { input: number; output: number };
  costClass?: 'free' | 'trial' | 'paid' | 'local' | 'unverified';
  pricingVerified?: boolean;
  catalogSource?: 'provider' | 'manual';
}

/** Every backend (Gemini, NVIDIA, ...) implements this single interface. */
export interface LLMProvider {
  id: string;
  complete(req: CompletionRequest): Promise<CompletionResult>;
  listModels?(signal?: AbortSignal): Promise<string[]>;
  listModelDetails?(signal?: AbortSignal): Promise<ModelDetails[]>;
}
