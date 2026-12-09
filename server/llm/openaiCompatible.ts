import type { CompletionRequest, CompletionResult, LLMProvider, ModelDetails } from './provider.js';
import { readChatCompletion } from './httpProviders.js';
import { providerFetch, providerResponseError } from './providerHttp.js';
import type { EncryptedProviderCredential } from './catalog.js';

function resolvePrice(model: Record<string, unknown>) {
  const pricing = (model.pricing ?? model.price) as Record<string, unknown> | undefined;
  if (!pricing) return undefined;
  const input = Number(pricing.prompt ?? pricing.input);
  const output = Number(pricing.completion ?? pricing.output);
  if (!Number.isFinite(input) || !Number.isFinite(output) || input < 0 || output < 0) return undefined;
  return { input, output };
}

function modelDetails(model: Record<string, unknown>, local: boolean): ModelDetails | undefined {
  const id = typeof model.id === 'string' ? model.id : undefined;
  if (!id || id.length > 200) return undefined;
  const pricing = resolvePrice(model);
  const architecture = model.architecture as Record<string, unknown> | undefined;
  const inputModalities = architecture?.input_modalities;
  const parameters = model.supported_parameters;
  return {
    id,
    vision: Array.isArray(inputModalities) && inputModalities.includes('image'),
    structured: Array.isArray(parameters) && parameters.includes('response_format'),
    toolCalling: Array.isArray(parameters) && (parameters.includes('tools') || parameters.includes('tool_choice')),
    streaming: true,
    contextWindow: Number(model.context_length ?? model.context_window ?? model.max_context_length) || undefined,
    price: pricing,
    costClass: local ? 'local' : pricing ? (pricing.input === 0 && pricing.output === 0 ? 'free' : 'paid') : 'unverified',
    pricingVerified: Boolean(pricing),
    catalogSource: 'provider',
  };
}

export interface OpenAICompatibleOptions {
  id: string;
  apiKey?: string;
  baseUrl: string;
  local?: boolean;
  trustedBuiltIn?: boolean;
  manualModels?: string[];
  credential?: EncryptedProviderCredential;
}

export class OpenAICompatibleProvider implements LLMProvider {
  readonly id: string;
  private readonly base: string;

  constructor(private readonly options: OpenAICompatibleOptions) {
    this.id = options.id;
    this.base = options.baseUrl.replace(/\/+$/, '');
  }

  private get headers() {
    return {
      ...(this.options.apiKey ? { Authorization: `Bearer ${this.options.apiKey}` } : {}),
      'Content-Type': 'application/json',
    };
  }

  async listModelDetails(signal?: AbortSignal): Promise<ModelDetails[]> {
    try {
      const response = await providerFetch(`${this.base}/models`, {
        headers: this.headers,
        signal,
      }, { local: this.options.local, trustedBuiltIn: this.options.trustedBuiltIn });
      if (!response.ok) throw await providerResponseError(response, this.options.apiKey);
      const data: unknown = await response.json();
      if (!data || typeof data !== 'object' || !('data' in data) || !Array.isArray(data.data)) {
        throw new Error('Provider model catalog did not return a data array.');
      }
      return data.data.flatMap((item: unknown) => {
        if (!item || typeof item !== 'object') return [];
        const detail = modelDetails(item as Record<string, unknown>, Boolean(this.options.local));
        return detail ? [detail] : [];
      });
    } catch (error) {
      if (!this.options.manualModels?.length || signal?.aborted) throw error;
      return this.options.manualModels.map((id) => ({
        id,
        streaming: true,
        costClass: this.options.local ? 'local' : 'unverified',
        pricingVerified: Boolean(this.options.local),
        catalogSource: 'manual',
      }));
    }
  }

  async listModels(signal?: AbortSignal): Promise<string[]> {
    return (await this.listModelDetails(signal)).map((model) => model.id);
  }

  async testConnection(signal?: AbortSignal): Promise<number> {
    const response = await providerFetch(`${this.base}/models`, {
      headers: this.headers,
      signal,
    }, { local: this.options.local, trustedBuiltIn: this.options.trustedBuiltIn });
    if (!response.ok) throw await providerResponseError(response, this.options.apiKey);
    const data: unknown = await response.json();
    if (!data || typeof data !== 'object' || !('data' in data) || !Array.isArray(data.data)) {
      throw new Error('Provider model catalog did not return a data array.');
    }
    return data.data.length;
  }

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const body = {
      model: req.model,
      messages: req.messages.map((message) => ({
        role: message.role,
        content: message.images?.length ? [
          { type: 'text', text: message.content },
          ...message.images.map((image) => ({
            type: 'image_url',
            image_url: { url: `data:${image.mimeType};base64,${image.data}` },
          })),
        ] : message.content,
      })),
      stream: Boolean(req.onDelta),
      ...(req.onDelta ? { stream_options: { include_usage: true } } : {}),
      max_tokens: req.maxTokens ?? 8192,
      ...(req.temperature === undefined ? {} : { temperature: req.temperature }),
      ...(req.responseMimeType === 'application/json' ? { response_format: { type: 'json_object' } } : {}),
    };
    const response = await providerFetch(`${this.base}/chat/completions`, {
      method: 'POST',
      headers: this.headers,
      body: JSON.stringify(body),
      signal: req.signal,
    }, { local: this.options.local, trustedBuiltIn: this.options.trustedBuiltIn });
    if (!response.ok) throw await providerResponseError(response, this.options.apiKey);
    return readChatCompletion(response, req);
  }
}
