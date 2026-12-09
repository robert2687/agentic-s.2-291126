import type { GenerationMode } from '../../shared/quality';
import { studioFetch } from '../lib/studioAccount';
import type {
  AgentConfig,
  AgentEvent,
  AgentId,
  AttachmentPayload,
  AIModelDetails,
  AIProviderAnalytics,
  AIProviderPreferences,
  AIProviderSummary,
  BundleResponse,
  PatchResult,
  PrdArtifact,
  ProjectFile,
  ProjectState,
  ServerCapabilities,
  TokenUsage,
} from '../../shared/types';

export class ProjectConflict extends Error {
  constructor(readonly project: ProjectState | null) {
    super('Project changed on the server');
  }
}

function projectPrecondition(revision: string | null) {
  return { 'X-Studio-Base-Revision': revision ?? '' };
}

async function parseSseStream<TComplete>(
  response: Response,
  onEvent: (event: AgentEvent) => void
): Promise<TComplete> {
  if (!response.ok || !response.body) {
    const errText = await response.text().catch(() => 'Request failed');
    throw new Error(errText || `HTTP ${response.status}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let completePayload: TComplete | null = null;
  let pipelineError: string | null = null;

  const processBlock = (block: string) => {
    const lines = block.split('\n');
    let eventName = 'message';
    const dataLines: string[] = [];

    for (const line of lines) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }

    if (dataLines.length === 0) return;
    const rawData = dataLines.join('\n');
    try {
      const parsed = JSON.parse(rawData);
      if (eventName === 'agent_event') {
        onEvent(parsed as AgentEvent);
      } else if (eventName === 'complete') {
        completePayload = parsed as TComplete;
      } else if (eventName === 'pipeline_error') {
        pipelineError = parsed?.error || 'Pipeline execution failed';
      }
    } catch {
      // Ignore partial JSON frames
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIndex = buffer.indexOf('\n\n');
    while (sepIndex !== -1) {
      const block = buffer.slice(0, sepIndex).trim();
      buffer = buffer.slice(sepIndex + 2);
      if (block) processBlock(block);
      sepIndex = buffer.indexOf('\n\n');
    }
  }

  if (buffer.trim()) {
    processBlock(buffer.trim());
  }

  if (pipelineError) {
    throw new Error(pipelineError);
  }
  if (!completePayload) {
    throw new Error('Pipeline ended without returning a result payload.');
  }
  return completePayload;
}

export const studioApi = {
  async getCapabilities(): Promise<ServerCapabilities> {
    const res = await studioFetch('/api/health');
    if (!res.ok) throw new Error('Failed to fetch server health');
    return res.json();
  },

  async getProviderHealth(signal?: AbortSignal): Promise<Record<string, {
    state: 'unknown' | 'healthy' | 'degraded' | 'unavailable'; latencyMs?: number;
  }>> {
    const res = await studioFetch('/api/provider-health', { signal });
    if (!res.ok) throw new Error('Failed to load provider health');
    return res.json();
  },

  async listAIProviders(): Promise<{ providers: AIProviderSummary[]; encryptionConfigured: boolean }> {
    const res = await studioFetch('/api/ai/providers');
    if (!res.ok) throw new Error('Failed to load AI provider settings');
    return res.json();
  },

  async saveAIProvider(
    id: string,
    value: {
      providerType: string;
      apiKey?: string;
      baseUrl?: string;
      manualModels: string[];
      allowProjectData: boolean;
    }
  ): Promise<void> {
    const res = await studioFetch(`/api/ai/providers/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(value),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      throw new Error(body?.error || 'Failed to save provider settings');
    }
  },

  async removeAIProvider(id: string): Promise<void> {
    const res = await studioFetch(`/api/ai/providers/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!res.ok) throw new Error('Failed to remove provider');
  },

  async testAIProvider(id: string): Promise<{ ok: boolean; modelCount: number; verifiedAt: string }> {
    const res = await studioFetch(`/api/ai/providers/${encodeURIComponent(id)}/test`, { method: 'POST' });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.error || 'Provider connection test failed');
    return body;
  },

  async listAIModels(): Promise<AIModelDetails[]> {
    const res = await studioFetch('/api/ai/models');
    if (!res.ok) throw new Error('Failed to load AI model catalog');
    const data = await res.json() as { models: AIModelDetails[] };
    return data.models;
  },

  async getAIProviderPreferences(): Promise<AIProviderPreferences> {
    const res = await studioFetch('/api/ai/preferences');
    if (!res.ok) throw new Error('Failed to load AI provider preferences');
    return res.json();
  },

  async saveAIProviderPreferences(
    preferences: AIProviderPreferences,
    confirmPaidAccess = false
  ): Promise<AIProviderPreferences> {
    const res = await studioFetch('/api/ai/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...preferences, confirmPaidAccess }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.error || 'Failed to save AI provider preferences');
    return body;
  },

  async getAIProviderAnalytics(): Promise<AIProviderAnalytics> {
    const res = await studioFetch('/api/ai/analytics');
    if (!res.ok) throw new Error('Failed to load AI provider analytics');
    return res.json();
  },

  async listModels(): Promise<Record<string, string[]>> {
    const res = await studioFetch('/api/models');
    if (!res.ok) throw new Error('Failed to load available models');
    return res.json();
  },

  async listProjects(): Promise<ProjectState[]> {
    const res = await studioFetch('/api/projects');
    if (!res.ok) throw new Error('Failed to load projects');
    const data = (await res.json()) as { projects: ProjectState[] };
    return data.projects;
  },

  async saveProject(project: ProjectState, revision: string | null): Promise<ProjectState> {
    const res = await studioFetch(`/api/projects/${encodeURIComponent(project.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...projectPrecondition(revision) },
      body: JSON.stringify(project),
    });
    if (res.status === 409) throw new ProjectConflict((await res.json()).project);
    if (!res.ok) throw new Error(`Save failed (HTTP ${res.status})`);
    const data = (await res.json()) as { project: ProjectState };
    return data.project;
  },

  async deleteProject(id: string, revision: string | null): Promise<void> {
    const res = await studioFetch(`/api/projects/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: projectPrecondition(revision),
    });
    if (res.status === 409) throw new ProjectConflict((await res.json()).project);
    if (!res.ok && res.status !== 404) throw new Error(`Delete failed (HTTP ${res.status})`);
  },

  async listAgents(): Promise<AgentConfig[]> {
    const res = await studioFetch('/api/agents');
    if (!res.ok) throw new Error('Failed to load agents');
    const data = (await res.json()) as { agents: AgentConfig[] };
    return data.agents;
  },

  async updateAgent(
    id: AgentId,
    updates: Pick<AgentConfig, 'systemPrompt' | 'model' | 'temperature'>
  ): Promise<AgentConfig> {
    const res = await studioFetch(`/api/agents/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    });
    if (!res.ok) throw new Error('Failed to update agent configuration');
    const data = (await res.json()) as { agent: AgentConfig };
    return data.agent;
  },

  async resetAgents(): Promise<AgentConfig[]> {
    const res = await studioFetch('/api/agents/reset', { method: 'POST' });
    if (!res.ok) throw new Error('Failed to reset agent configurations');
    const data = (await res.json()) as { agents: AgentConfig[] };
    return data.agents;
  },

  async bundlePreview(files: ProjectFile[]): Promise<BundleResponse> {
    const res = await studioFetch('/api/preview/bundle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ files }),
    });
    return res.json();
  },

  async runGeneratePipeline(
    payload: {
      projectId?: string;
      prompt: string;
      stack: string[];
      costConsent?: boolean;
      model?: string;
      qualityMode?: GenerationMode;
      attachments?: AttachmentPayload[];
      projectAssets?: ProjectFile[];
      agentOverrides?: Record<
        string,
        { systemPrompt?: string; model?: string; temperature?: number }
      >;
    },
    onEvent: (event: AgentEvent) => void,
    signal?: AbortSignal
  ): Promise<ProjectState> {
    const res = await studioFetch('/api/pipeline/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
    const out = await parseSseStream<{ project: ProjectState }>(res, onEvent);
    return out.project;
  },

  async runRefinePipeline(
    payload: {
      projectId: string;
      refinementPrompt: string;
      costConsent?: boolean;
      model?: string;
      qualityMode?: GenerationMode;
      currentFiles: ProjectFile[];
      prd?: PrdArtifact;
      attachments?: AttachmentPayload[];
    },
    onEvent: (event: AgentEvent) => void,
    signal?: AbortSignal
  ): Promise<{ files: ProjectFile[]; prd?: PrdArtifact; logs: AgentEvent[]; escalated: boolean; usage?: TokenUsage }> {
    const res = await studioFetch('/api/pipeline/refine', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
    return parseSseStream(res, onEvent);
  },

  async runPatchPipeline(
    payload: {
      projectId: string;
      errorMessage: string;
      costConsent?: boolean;
      stackTrace?: string;
      files: ProjectFile[];
      retryCount: number;
      model?: string;
      qualityMode?: GenerationMode;
    },
    onEvent: (event: AgentEvent) => void,
    signal?: AbortSignal
  ): Promise<PatchResult & { retryCount: number; escalated: boolean; logs: AgentEvent[]; usage?: TokenUsage }> {
    const res = await studioFetch('/api/pipeline/patch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
    return parseSseStream(res, onEvent);
  },
};
