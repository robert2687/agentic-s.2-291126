import { readChatCompletion, requireResponse } from './httpProviders.js';
import type { CompletionRequest, CompletionResult, LLMProvider } from './provider.js';
import { providerFetch, providerResponseError } from './providerHttp.js';

const DEFAULT_BASE_URL = 'https://integrate.api.nvidia.com/v1';
const MAX_RETRIES = 4;
const DEFAULT_REQUEST_TIMEOUT_MS = 120_000;
const NEMOTRON_MODEL = 'nvidia/nemotron-3-ultra-550b-a55b';
const LIGHTNING_MODEL = 'nvidia/nemotron-3.5-lightning-30b-a3b';
const NEMOTRON_MAX_TOKENS = 16_384;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, ms);
    const abort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException('Request aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', abort, { once: true });
  });
}

function retryDelay(response: Response, attempt: number): number {
  const header = response.headers.get('retry-after');
  if (header) {
    const seconds = Number(header);
    const date = Date.parse(header);
    const delay = Number.isFinite(seconds) ? seconds * 1000 : Number.isFinite(date) ? date - Date.now() : NaN;
    if (Number.isFinite(delay) && delay >= 0) return Math.min(delay, 60 * 60_000);
  }
  return 2000 * 2 ** attempt;
}

const getRequestTimeoutMs = (adaptive?: number) => {
  const configuredTimeout = Number(process.env.NVIDIA_REQUEST_TIMEOUT_MS);
  return Number.isFinite(configuredTimeout) && configuredTimeout > 0
    ? configuredTimeout
    : adaptive ?? DEFAULT_REQUEST_TIMEOUT_MS;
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

  constructor(private apiKey: string, private baseUrl = DEFAULT_BASE_URL) {}

  private get base() {
    return this.baseUrl.replace(/\/+$/, '');
  }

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
        stream: Boolean(req.onDelta),
      };

      if (isKimiK31) {
        payload.reasoning_effort = 'low';
      }

      if (isNemotron) {
        payload.top_p = 0.95;
        payload.chat_template_kwargs = { enable_thinking: !req.concisePlanning };
      }

      if (req.model === LIGHTNING_MODEL && req.concisePlanning) {
        payload.reasoning_budget = 384;
      }

      if (req.responseMimeType === 'application/json') {
        payload.response_format = { type: 'json_object' };
      }

      const requestStart = Date.now();
      const timeoutMs = getRequestTimeoutMs(req.timeoutMs);
      const controller = new AbortController();
      let timedOut = false;
      let shouldRetry = false;
      let delayBeforeRetryMs = 0;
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
        let res = await providerFetch(`${this.base}/chat/completions`, {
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
            res = await providerFetch(`${this.base}/chat/completions`, {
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
          delayBeforeRetryMs = retryDelay(res, attempt);
        } else if (!res.ok) {
          throw await providerResponseError(res, this.apiKey);
        } else {
          const completed = await readChatCompletion(res, req);
          const text = stripThinking(completed.text);
          if (!text) throw new Error('Model returned empty content');
          result = { ...completed, text };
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
        if (delayBeforeRetryMs >= timeoutMs) {
          throw new Error(`NVIDIA provider requested a retry delay of ${delayBeforeRetryMs} ms, beyond the request timeout.`);
        }
        await sleep(delayBeforeRetryMs, req.signal);
        continue;
      }
      if (result) return result;
    }
  }

  async listModels(signal?: AbortSignal): Promise<string[]> {
    const response = await requireResponse(await providerFetch(`${this.base}/models`, {
      headers: { Authorization: `Bearer ${this.apiKey}` },
      signal,
    }, { trustedBuiltIn: this.base === DEFAULT_BASE_URL }));
    const data = await response.json() as { data?: Array<{ id: string }> };
    if (!Array.isArray(data.data)) throw new Error('Invalid NVIDIA model catalog');
    return data.data.flatMap((model) =>
      typeof model.id === 'string' && isGenerativeChatModel(model.id) ? [model.id] : []
    );
  }
}
