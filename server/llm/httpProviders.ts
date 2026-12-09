import type { ChatMessage, CompletionRequest, CompletionResult, LLMProvider, ModelDetails } from './provider.js';
import { readServerEvents } from './stream.js';

function imageUrl(image: NonNullable<ChatMessage['images']>[number]) {
  return `data:${image.mimeType};base64,${image.data}`;
}

export function openAIMessage(message: ChatMessage) {
  return {
    role: message.role,
    content: message.images?.length ? [
      { type: 'text', text: message.content },
      ...message.images.map((image) => ({ type: 'image_url', image_url: { url: imageUrl(image) } })),
    ] : message.content,
  };
}

export async function requireResponse(response: Response) {
  if (response.ok) return response;
  const detail = (await response.text()).slice(0, 400).replace(/(?:sk|nvapi)-[\w-]{12,}/g, '[redacted]');
  throw new Error(`Provider HTTP ${response.status}${detail ? `: ${detail}` : ''}`);
}

function usageFromChat(raw?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number; cost?: number }) {
  if (!raw) return undefined;
  const inputTokens = raw.prompt_tokens ?? 0;
  const outputTokens = raw.completion_tokens ?? 0;
  return { inputTokens, outputTokens, totalTokens: raw.total_tokens ?? inputTokens + outputTokens,
    estimatedCostUsd: typeof raw.cost === 'number' && raw.cost >= 0 ? raw.cost : undefined };
}

export async function readChatCompletion(response: Response, req: CompletionRequest): Promise<CompletionResult> {
  let text = '';
  let usage: CompletionResult['usage'];
  if (response.headers.get('content-type')?.includes('text/event-stream')) {
    for await (const event of readServerEvents(response)) {
      if (event.error) throw new Error(`Provider stream failed: ${String(event.error.message ?? 'unknown error')}`);
      const delta = event.choices?.[0]?.delta?.content;
      if (typeof delta === 'string') {
        text += delta;
        req.onDelta?.(delta);
      }
      usage = usageFromChat(event.usage) ?? usage;
    }
  } else {
    const data = await response.json();
    text = data.choices?.[0]?.message?.content ?? '';
    usage = usageFromChat(data.usage);
  }
  if (!text.trim()) throw new Error('Provider returned empty content');
  return { text, usage };
}

export class ChatApiProvider implements LLMProvider {
  constructor(readonly id: 'openai' | 'openrouter', private readonly key: string) {}

  private get base() {
    return this.id === 'openai' ? 'https://api.openai.com/v1' : 'https://openrouter.ai/api/v1';
  }

  private get headers() {
    return { Authorization: `Bearer ${this.key}`, 'Content-Type': 'application/json' };
  }

  async listModelDetails(signal?: AbortSignal): Promise<ModelDetails[]> {
    const data = await (await requireResponse(await fetch(`${this.base}/models`, { headers: this.headers, signal }))).json();
    if (!Array.isArray(data.data)) throw new Error('Invalid provider model catalog');
    return data.data.flatMap((model: {
      id?: string;
      architecture?: { input_modalities?: string[]; output_modalities?: string[] };
      supported_parameters?: string[];
      pricing?: { prompt?: string; completion?: string };
    }) => {
      if (typeof model.id !== 'string' || (model.architecture?.output_modalities &&
        !model.architecture.output_modalities.includes('text'))) return [];
      const prompt = Number(model.pricing?.prompt);
      const completion = Number(model.pricing?.completion);
      return [{
        id: model.id, vision: model.architecture?.input_modalities?.includes('image'),
        structured: model.supported_parameters?.includes('response_format'),
        price: Number.isFinite(prompt) && Number.isFinite(completion) && prompt >= 0 && completion >= 0
          ? { input: prompt, output: completion } : undefined,
      }];
    });
  }

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const body = {
      model: req.model,
      messages: req.messages.map(openAIMessage),
      stream: true,
      stream_options: { include_usage: true },
      [this.id === 'openrouter' ? 'max_tokens' : 'max_completion_tokens']: req.maxTokens ?? 8192,
      ...(req.responseMimeType === 'application/json' ? { response_format: { type: 'json_object' } } : {}),
    };
    return readChatCompletion(await requireResponse(await fetch(`${this.base}/chat/completions`, {
      method: 'POST', headers: this.headers, signal: req.signal, body: JSON.stringify(body),
    })), req);
  }
}

export class AnthropicProvider implements LLMProvider {
  readonly id = 'anthropic';
  private readonly base = 'https://api.anthropic.com/v1';
  constructor(private readonly key: string) {}

  private get headers() {
    return { 'x-api-key': this.key, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' };
  }

  async listModels(signal?: AbortSignal): Promise<string[]> {
    const ids: string[] = [];
    let cursor: string | undefined;
    do {
      const url = new URL(`${this.base}/models`);
      url.searchParams.set('limit', '100');
      if (cursor) url.searchParams.set('after_id', cursor);
      const page = await (await requireResponse(await fetch(url, { headers: this.headers, signal }))).json();
      if (!Array.isArray(page.data)) throw new Error('Invalid Anthropic model catalog');
      ids.push(...page.data.flatMap((model: { id?: string }) => typeof model.id === 'string' ? [model.id] : []));
      const next = page.has_more && typeof page.last_id === 'string' ? page.last_id : undefined;
      if (next === cursor) break;
      cursor = next;
    } while (cursor && ids.length < 1_000);
    return ids;
  }

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const body = {
      model: req.model,
      system: req.messages.filter((message) => message.role === 'system').map((message) => message.content).join('\n\n'),
      messages: req.messages.filter((message) => message.role !== 'system').map((message) => ({
        role: message.role,
        content: [
          { type: 'text', text: message.content },
          ...((message.images ?? []).map((image) => ({
            type: 'image', source: { type: 'base64', media_type: image.mimeType, data: image.data },
          }))),
        ],
      })),
      max_tokens: req.maxTokens ?? 8192,
      stream: true,
    };
    const response = await requireResponse(await fetch(`${this.base}/messages`, {
      method: 'POST', headers: this.headers, signal: req.signal, body: JSON.stringify(body),
    }));
    let text = '';
    let inputTokens = 0;
    let outputTokens = 0;
    let hasUsage = false;
    for await (const event of readServerEvents(response)) {
      if (event.type === 'error') throw new Error(`Provider stream failed: ${String(event.error?.message ?? 'unknown error')}`);
      const usage = event.message?.usage ?? event.usage;
      if (usage) {
        inputTokens = usage.input_tokens ?? inputTokens;
        outputTokens = usage.output_tokens ?? outputTokens;
        hasUsage = true;
      }
      if (event.delta?.type === 'text_delta' && typeof event.delta.text === 'string') {
        text += event.delta.text;
        req.onDelta?.(event.delta.text);
      }
    }
    if (!text.trim()) throw new Error('Provider returned empty content');
    return { text, usage: hasUsage ? { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens } : undefined };
  }
}
