import type {
  AgentConfig,
  AgentEvent,
  AgentId,
  AttachmentPayload,
  BundleResponse,
  PatchResult,
  PrdArtifact,
  ProjectFile,
  ProjectState,
  ServerCapabilities,
} from '../../shared/types';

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
    const res = await fetch('/api/health');
    if (!res.ok) throw new Error('Failed to fetch server health');
    return res.json();
  },

  async listModels(): Promise<Record<string, string[]>> {
    const res = await fetch('/api/models');
    if (!res.ok) throw new Error('Failed to load available models');
    return res.json();
  },

  async listProjects(): Promise<ProjectState[]> {
    const res = await fetch('/api/projects');
    if (!res.ok) throw new Error('Failed to load projects');
    const data = (await res.json()) as { projects: ProjectState[] };
    return data.projects;
  },

  async saveProject(project: ProjectState): Promise<ProjectState> {
    const res = await fetch(`/api/projects/${encodeURIComponent(project.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(project),
    });
    if (!res.ok) throw new Error('Failed to save project');
    const data = (await res.json()) as { project: ProjectState };
    return data.project;
  },

  async deleteProject(id: string): Promise<void> {
    const res = await fetch(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!res.ok) throw new Error('Failed to delete project');
  },

  async listAgents(): Promise<AgentConfig[]> {
    const res = await fetch('/api/agents');
    if (!res.ok) throw new Error('Failed to load agents');
    const data = (await res.json()) as { agents: AgentConfig[] };
    return data.agents;
  },

  async updateAgent(
    id: AgentId,
    updates: Pick<AgentConfig, 'systemPrompt' | 'model' | 'temperature'>
  ): Promise<AgentConfig> {
    const res = await fetch(`/api/agents/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    });
    if (!res.ok) throw new Error('Failed to update agent configuration');
    const data = (await res.json()) as { agent: AgentConfig };
    return data.agent;
  },

  async resetAgents(): Promise<AgentConfig[]> {
    const res = await fetch('/api/agents/reset', { method: 'POST' });
    if (!res.ok) throw new Error('Failed to reset agent configurations');
    const data = (await res.json()) as { agents: AgentConfig[] };
    return data.agents;
  },

  async bundlePreview(files: ProjectFile[]): Promise<BundleResponse> {
    const res = await fetch('/api/preview/bundle', {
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
      model?: string;
      attachments?: AttachmentPayload[];
      agentOverrides?: Record<
        string,
        { systemPrompt?: string; model?: string; temperature?: number }
      >;
    },
    onEvent: (event: AgentEvent) => void,
    signal?: AbortSignal
  ): Promise<ProjectState> {
    const res = await fetch('/api/pipeline/generate', {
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
      model?: string;
      currentFiles: ProjectFile[];
      prd?: PrdArtifact;
      attachments?: AttachmentPayload[];
    },
    onEvent: (event: AgentEvent) => void,
    signal?: AbortSignal
  ): Promise<{ files: ProjectFile[]; prd?: PrdArtifact; logs: AgentEvent[]; escalated: boolean }> {
    const res = await fetch('/api/pipeline/refine', {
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
      stackTrace?: string;
      files: ProjectFile[];
      retryCount: number;
      model?: string;
    },
    onEvent: (event: AgentEvent) => void,
    signal?: AbortSignal
  ): Promise<PatchResult & { retryCount: number; escalated: boolean; logs: AgentEvent[] }> {
    const res = await fetch('/api/pipeline/patch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
    return parseSseStream(res, onEvent);
  },
};
