export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface CompletionRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  responseMimeType?: 'application/json' | 'text/plain';
  responseSchema?: Record<string, unknown>;
}

export interface CompletionUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface CompletionResult {
  text: string;
  usage?: CompletionUsage;
}

/** Every backend (Gemini, NVIDIA, ...) implements this single interface. */
export interface LLMProvider {
  id: string;
  complete(req: CompletionRequest): Promise<CompletionResult>;
  listModels?(): Promise<string[]>;
}
