import type { CompletionRequest, CompletionResult, LLMProvider } from './provider.js';

const BASE_URL = 'https://integrate.api.nvidia.com/v1'; // OpenAI-compatible endpoint
const MAX_RETRIES = 4;
const DEFAULT_REQUEST_TIMEOUT_MS = 120_000;
const NEMOTRON_MODEL = 'nvidia/nemotron-3-ultra-550b-a55b';
const NEMOTRON_MAX_TOKENS = 16_384;

export const NVIDIA_DEFAULT_MODELS = [
  'stepfun-ai/step-5-preview',
  'nvidia/nemotron-3.5-bolt-e4b',
  'nvidia/nemotron-3.5-lightning-30b-a3b',
  'nvidia/nemotron-3-ultra-550b-a55b',
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
  'moonshotai/kimi-k3.1-pro',
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const getRequestTimeoutMs = () => {
  const configuredTimeout = Number(process.env.NVIDIA_REQUEST_TIMEOUT_MS);
  return Number.isFinite(configuredTimeout) && configuredTimeout > 0
    ? configuredTimeout
    : DEFAULT_REQUEST_TIMEOUT_MS;
};

/** Reasoning models may emit <think>...</think>; remove it so only the answer remains. */
const stripThinking = (t: string) =>
  t
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<analysis>[\s\S]*?<\/analysis>/gi, '')
    .replace(/^\s*(?:Thinking|Analysis):[\s\S]*?\n(?:Answer|Final):\s*/i, '')
    .trim();

function isGenerativeChatModel(id: string): boolean {
  const normalized = id.toLowerCase();
  const excluded = [
    'embed',
    'embedding',
    'rerank',
    'clip',
    'gliner',
    'pii',
    'video-detector',
    'content-safety',
    'safety',
    'calibration',
    'translate',
    'synthetic-video',
  ];
  return !excluded.some((token) => normalized.includes(token));
}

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

      const requestStart = Date.now();
      const timeoutMs = getRequestTimeoutMs();
      const controller = new AbortController();
      let timedOut = false;
      let shouldRetry = false;
      let result: CompletionResult | undefined;
      const timeout = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
      const abortFromCaller = () => controller.abort(req.signal?.reason);
      if (req.signal?.aborted) {
        abortFromCaller();
      } else {
        req.signal?.addEventListener('abort', abortFromCaller, { once: true });
      }

      console.info('[nvidia] request started', {
        modelId: req.model,
        requestStart: new Date(requestStart).toISOString(),
        timeoutMs,
        attempt: attempt + 1,
      });

      try {
        let res = await fetch(`${BASE_URL}/chat/completions`, {
          method: 'POST',
          signal: controller.signal,
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        });

        if (!res.ok && (res.status === 400 || res.status === 422)) {
          const errorText = (await res.clone().text()).toLowerCase();
          const compatiblePayload: Record<string, unknown> = { ...payload };
          if (errorText.includes('response_format')) delete compatiblePayload.response_format;
          if (errorText.includes('temperature')) delete compatiblePayload.temperature;
          if (errorText.includes('top_p')) delete compatiblePayload.top_p;
          if (errorText.includes('max_tokens') && !errorText.includes('max_completion_tokens')) {
            delete compatiblePayload.max_tokens;
            compatiblePayload.max_completion_tokens = payload.max_tokens;
          }
          if (JSON.stringify(compatiblePayload) !== JSON.stringify(payload)) {
            res = await fetch(`${BASE_URL}/chat/completions`, {
              method: 'POST',
              signal: controller.signal,
              headers: {
                Authorization: `Bearer ${this.apiKey}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify(compatiblePayload),
            });
          }
        }

        const headersReceived = Date.now();
        console.info('[nvidia] response headers received', {
          modelId: req.model,
          status: res.status,
          responseHeadersReceived: new Date(headersReceived).toISOString(),
          durationMs: headersReceived - requestStart,
        });

        // Free tier is rate limited (about 40 requests/minute): back off and retry.
        if ((res.status === 429 || res.status >= 500) && attempt < MAX_RETRIES) {
          shouldRetry = true;
        } else if (!res.ok) {
          throw new Error(`NVIDIA API ${res.status}: ${(await res.text()).slice(0, 500)}`);
        } else {
          const data = (await res.json()) as {
            choices?: Array<{ message?: { content?: string | null } }>;
            usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
          };
          const bodyParsed = Date.now();
          const text = stripThinking(data.choices?.[0]?.message?.content ?? '');
          console.info('[nvidia] response body parsed', {
            modelId: req.model,
            bodyParsed: new Date(bodyParsed).toISOString(),
            durationMs: bodyParsed - requestStart,
            contentLength: text.length,
          });

          if (!text) {
            throw new Error('Model returned empty content');
          }

          result = {
            text,
            usage: data.usage
              ? {
                  inputTokens: data.usage.prompt_tokens ?? 0,
                  outputTokens: data.usage.completion_tokens ?? 0,
                  totalTokens: data.usage.total_tokens ?? 0,
                }
              : undefined,
          };
        }
      } catch (error) {
        if (timedOut) {
          throw new Error(`NVIDIA request for model ${req.model} timed out after ${timeoutMs} ms`);
        }
        throw error;
      } finally {
        clearTimeout(timeout);
        req.signal?.removeEventListener('abort', abortFromCaller);
        console.info('[nvidia] request finished', {
          modelId: req.model,
          totalDurationMs: Date.now() - requestStart,
          timedOut,
        });
      }

      if (shouldRetry) {
        await sleep(2000 * 2 ** attempt);
        continue;
      }
      if (result) return result;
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
          if (m?.id && isGenerativeChatModel(m.id)) merged.add(m.id);
        }
      }
    } catch {
      // Fall back to curated NVIDIA_DEFAULT_MODELS when /models is unreachable
    }
    return Array.from(merged).sort();
  }
}
