import type { CompletionRequest, CompletionResult, LLMProvider } from './provider.js';

const BASE_URL = 'https://integrate.api.nvidia.com/v1'; // OpenAI-compatible endpoint
const MAX_RETRIES = 4;
const NEMOTRON_MODEL = 'nvidia/nemotron-3-ultra-550b-a55b';
const NEMOTRON_MAX_TOKENS = 16_384;

export const NVIDIA_DEFAULT_MODELS = [
  'nvidia/nemotron-3-ultra-550b-a55b',
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
  'moonshotai/kimi-k3.1-pro',
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Reasoning models may emit <think>...</think>; remove it so only the answer remains. */
const stripThinking = (t: string) => t.replace(/<think>[\s\S]*?<\/think>/g, '').trim();

export class NvidiaProvider implements LLMProvider {
  id = 'nvidia';

  constructor(private apiKey: string) {}

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const isNemotron = req.model === NEMOTRON_MODEL;
    const messages = req.messages.map((m) =>
      m.images?.length
        ? {
            role: m.role,
            // OpenAI-style multimodal content: text part + image_url parts (data URLs)
            content: [
              { type: 'text', text: m.content },
              ...m.images.map((i) => ({
                type: 'image_url',
                image_url: { url: `data:${i.mimeType};base64,${i.data}` },
              })),
            ],
          }
        : { role: m.role, content: m.content }
    );

    for (let attempt = 0; ; attempt++) {
      const isKimiK31 = req.model === 'moonshotai/kimi-k3.1-pro';
      const payload: Record<string, unknown> = {
        model: req.model,
        messages,
        temperature: req.temperature ?? (isNemotron ? 1 : 0.4),
        max_tokens: isNemotron
          ? Math.min(req.maxTokens ?? NEMOTRON_MAX_TOKENS, NEMOTRON_MAX_TOKENS)
          : isKimiK31
            ? Math.min(req.maxTokens ?? 16384, 16384)
            : (req.maxTokens ?? 16000),
        stream: false,
      };

      if (isKimiK31) {
        payload.reasoning_effort = 'low';
      }

      if (isNemotron) {
        payload.top_p = 0.95;
        payload.chat_template_kwargs = { enable_thinking: true };
      }

      if (req.responseMimeType === 'application/json') {
        payload.response_format = { type: 'json_object' };
      }

      const res = await fetch(`${BASE_URL}/chat/completions`, {
        method: 'POST',
        signal: req.signal,
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      // Free tier is rate limited (about 40 requests/minute): back off and retry.
      if ((res.status === 429 || res.status >= 500) && attempt < MAX_RETRIES) {
        await sleep(2000 * 2 ** attempt);
        continue;
      }
      if (!res.ok) {
        throw new Error(`NVIDIA API ${res.status}: ${(await res.text()).slice(0, 500)}`);
      }

      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string | null } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      };

      return {
        text: stripThinking(data.choices?.[0]?.message?.content ?? ''),
        usage: data.usage
          ? {
              inputTokens: data.usage.prompt_tokens ?? 0,
              outputTokens: data.usage.completion_tokens ?? 0,
              totalTokens: data.usage.total_tokens ?? 0,
            }
          : undefined,
      };
    }
  }

  /** Lists model IDs available to your key (OpenAI-style /models endpoint), ensuring curated NIM models appear. */
  async listModels(): Promise<string[]> {
    const merged = new Set<string>(NVIDIA_DEFAULT_MODELS);
    try {
      const res = await fetch(`${BASE_URL}/models`, {
        headers: { Authorization: `Bearer ${this.apiKey}` },
      });
      if (res.ok) {
        const data = (await res.json()) as { data?: Array<{ id: string }> };
        for (const m of data.data ?? []) {
          if (m?.id) merged.add(m.id);
        }
      }
    } catch {
      // Fall back to curated NVIDIA_DEFAULT_MODELS when /models is unreachable
    }
    return Array.from(merged).sort();
  }
}
