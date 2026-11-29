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
      .map((m) => {
        const parts: Array<
          { text: string } | { inlineData: { mimeType: string; data: string } }
        > = [];
        if (m.attachments && m.attachments.length > 0) {
          for (const att of m.attachments) {
            if (att.kind === 'image') {
              parts.push({
                inlineData: {
                  mimeType: att.mimeType,
                  data: att.data,
                },
              });
            } else {
              parts.push({
                text: `<attached_file name="${att.name}">\n${att.data}\n</attached_file>`,
              });
            }
          }
        }
        parts.push({ text: m.content });
        return {
          role: m.role === 'assistant' ? 'model' : 'user',
          parts,
        };
      });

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

    const response = await this.ai.models.generateContent({
      model: req.model,
      contents,
      config,
    });

    return {
      text: response.text ?? '',
      usage: response.usageMetadata
        ? {
            inputTokens: response.usageMetadata.promptTokenCount ?? 0,
            outputTokens: response.usageMetadata.candidatesTokenCount ?? 0,
            totalTokens: response.usageMetadata.totalTokenCount ?? 0,
          }
        : undefined,
    };
  }

  async listModels(): Promise<string[]> {
    return [
      'gemini-4-hydrogen',
      'gemini-4-neon',
      'gemini-4-carbon',
      'gemini-2.5-pro',
      'gemini-2.5-flash',
      'gemini-3.1-pro-preview',
    ];
  }
}
