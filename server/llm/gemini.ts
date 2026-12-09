import { GoogleGenAI } from '@google/genai';
import type { CompletionRequest, CompletionResult, LLMProvider } from './provider.js';

function isGemini4Model(model: string): boolean {
  return model.startsWith('gemini-4-');
}

export class GeminiProvider implements LLMProvider {
  id = 'gemini';
  private ai: GoogleGenAI;

  constructor(apiKey: string) {
    this.ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const system = req.messages
      .filter((m) => m.role === 'system')
      .map((m) => m.content)
      .join('\n\n');

    const contents = req.messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [
          { text: m.content },
          ...(m.images ?? []).map((i) => ({ inlineData: { mimeType: i.mimeType, data: i.data } })),
        ],
      }));

    const config: Record<string, unknown> = {
      systemInstruction: system || undefined,
    };

    if (!isGemini4Model(req.model)) {
      config.temperature = req.temperature ?? 0.4;
      if (typeof req.maxTokens === 'number') {
        config.maxOutputTokens = req.maxTokens;
      }
    }

    if (req.responseMimeType) {
      config.responseMimeType = req.responseMimeType;
    }

    if (req.responseSchema) {
      config.responseSchema = req.responseSchema;
    }

    if (req.signal) {
      config.abortSignal = req.signal;
    }

    const payload = { model: req.model, contents, config };
    const stream = await this.ai.models.generateContentStream(payload);
    let text = '';
    let usage: CompletionResult['usage'];
    for await (const chunk of stream) {
      if (chunk.text) {
        text += chunk.text;
        req.onDelta?.(chunk.text);
      }
      if (chunk.usageMetadata) {
        usage = {
          inputTokens: chunk.usageMetadata.promptTokenCount ?? 0,
          outputTokens: chunk.usageMetadata.candidatesTokenCount ?? 0,
          totalTokens: chunk.usageMetadata.totalTokenCount ?? 0,
        };
      }
    }
    if (!text.trim()) throw new Error('Provider returned empty content');
    return { text, usage };
  }

  async listModels(signal?: AbortSignal): Promise<string[]> {
    const pager = await this.ai.models.list({ config: { pageSize: 100, abortSignal: signal } });
    const ids: string[] = [];
    for await (const model of pager) {
      if (model.name?.includes('gemini-') && model.supportedActions?.includes('generateContent')) {
        ids.push(model.name.replace(/^models\//, ''));
      }
    }
    return ids;
  }
}
