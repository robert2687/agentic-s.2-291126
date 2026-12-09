import { readServerEvents } from './stream.js';
import type { CompletionRequest, CompletionResult, LLMProvider, ModelDetails } from './provider.js';
import { providerFetch, providerResponseError } from './providerHttp.js';

export class CohereProvider implements LLMProvider {
  readonly id = 'cohere';
  private readonly base: string;

  constructor(private readonly apiKey: string, baseUrl = 'https://api.cohere.com') {
    this.base = baseUrl.replace(/\/+$/, '');
  }

  private get headers() {
    return { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' };
  }

  async listModelDetails(signal?: AbortSignal): Promise<ModelDetails[]> {
    const response = await providerFetch(`${this.base}/v1/models?endpoint=chat`, {
      headers: this.headers,
      signal,
    }, { trustedBuiltIn: this.base === 'https://api.cohere.com' });
    if (!response.ok) throw await providerResponseError(response, this.apiKey);
    const data: unknown = await response.json();
    if (!data || typeof data !== 'object' || !('models' in data) || !Array.isArray(data.models)) {
      throw new Error('Cohere model catalog did not return a models array.');
    }
    return data.models.flatMap((entry: unknown) => {
      if (!entry || typeof entry !== 'object' || !('name' in entry) || typeof entry.name !== 'string') return [];
      const item = entry as { name: string; context_length?: number; endpoints?: string[] };
      return [{
        id: item.name,
        contextWindow: item.context_length,
        toolCalling: true,
        streaming: true,
        costClass: 'unverified' as const,
        pricingVerified: false,
      }];
    });
  }

  async listModels(signal?: AbortSignal): Promise<string[]> {
    return (await this.listModelDetails(signal)).map((model) => model.id);
  }

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const response = await providerFetch(`${this.base}/v2/chat`, {
      method: 'POST',
      headers: this.headers,
      signal: req.signal,
      body: JSON.stringify({
        model: req.model,
        messages: req.messages.map(({ role, content }) => ({ role, content })),
        stream: Boolean(req.onDelta),
        max_tokens: req.maxTokens ?? 8192,
        ...(req.temperature === undefined ? {} : { temperature: req.temperature }),
        ...(req.responseMimeType === 'application/json' ? { response_format: { type: 'json_object' } } : {}),
      }),
    }, { trustedBuiltIn: this.base === 'https://api.cohere.com' });
    if (!response.ok) throw await providerResponseError(response, this.apiKey);
    if (!req.onDelta) {
      const data: unknown = await response.json();
      const message = data && typeof data === 'object' && 'message' in data ? data.message : undefined;
      const content = message && typeof message === 'object' && 'content' in message ? message.content : undefined;
      const text = Array.isArray(content)
        ? content.flatMap((part) => part && typeof part === 'object' && 'text' in part &&
          typeof part.text === 'string' ? [part.text] : []).join('')
        : '';
      if (!text.trim()) throw new Error('Cohere returned empty content.');
      return { text };
    }

    let text = '';
    let usage: CompletionResult['usage'];
    for await (const event of readServerEvents(response)) {
      if (event.type === 'error') throw new Error(`Cohere stream failed: ${String(event.message ?? 'unknown error')}`);
      const delta = event.delta?.message?.content?.text;
      if (typeof delta === 'string') {
        text += delta;
        req.onDelta(delta);
      }
      const billed = event.usage?.billed_units;
      if (billed) {
        const inputTokens = Number(billed.input_tokens) || 0;
        const outputTokens = Number(billed.output_tokens) || 0;
        usage = { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens };
      }
    }
    if (!text.trim()) throw new Error('Cohere returned empty content.');
    return { text, usage };
  }
}
