import type { CompletionRequest, CompletionResult, LLMProvider } from './provider.js';

const BASE_URL = 'https://integrate.api.nvidia.com/v1'; // OpenAI-compatible endpoint
const MAX_RETRIES = 4;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Reasoning models may emit <think>...</think>; remove it so only the answer remains. */
const stripThinking = (t: string) => t.replace(/<think>[\s\S]*?<\/think>/g, '').trim();

export class NvidiaProvider implements LLMProvider {
  id = 'nvidia';

  constructor(private apiKey: string) {}

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const formattedMessages = req.messages.map((m) => {
      if (!m.attachments || m.attachments.length === 0) {
        return { role: m.role, content: m.content };
      }
      const textBlocks = m.attachments
        .filter((a) => a.kind === 'text')
        .map((a) => `<attached_file name="${a.name}">\n${a.data}\n</attached_file>`)
        .join('\n\n');
      const combinedText = textBlocks ? `${textBlocks}\n\n${m.content}` : m.content;
      const imageAtts = m.attachments.filter((a) => a.kind === 'image');
      if (imageAtts.length === 0) {
        return { role: m.role, content: combinedText };
      }
      return {
        role: m.role,
        content: [
          { type: 'text', text: combinedText },
          ...imageAtts.map((img) => ({
            type: 'image_url',
            image_url: { url: `data:${img.mimeType};base64,${img.data}` },
          })),
        ],
      };
    });

    for (let attempt = 0; ; attempt++) {
      const payload: Record<string, unknown> = {
        model: req.model,
        messages: formattedMessages,
        temperature: req.temperature ?? 0.4,
        max_tokens: req.maxTokens ?? 16000,
        stream: false,
      };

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

  /** Lists model IDs available to your key (OpenAI-style /models endpoint). */
  async listModels(): Promise<string[]> {
    const res = await fetch(`${BASE_URL}/models`, {
      headers: { Authorization: `Bearer ${this.apiKey}` },
    });
    if (!res.ok) throw new Error(`NVIDIA models ${res.status}`);
    const data = (await res.json()) as { data: Array<{ id: string }> };
    return data.data.map((m) => m.id).sort();
  }
}
