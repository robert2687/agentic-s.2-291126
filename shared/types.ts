import type { z } from 'zod';
import type { GenerationStage, QualityReport, VisualDirectionSchema } from './quality.js';

export type AgentId = 'planner' | 'designer' | 'architect' | 'coder' | 'patcher';

export const AUTO_MODEL_ID = 'auto';

export type AgentStatus = 'idle' | 'running' | 'done' | 'error';

export type ProjectStatus = 'Ready' | 'Building' | 'Live' | 'Error';

export type NavSection =
  | 'home'
  | 'projects'
  | 'session'
  | 'templates'
  | 'knowledge'
  | 'agents'
  | 'settings';

export interface AgentEvent {
  id: string;
  agent: GenerationStage;
  status: AgentStatus;
  message: string;
  timestamp: string;
  filesChanged: string[];
  model?: string;
  provider?: string;
  durationMs?: number;
  attempt?: number;
}

export interface ProjectFile {
  path: string;
  content: string;
  language: string;
}

export interface ProjectVersion {
  id: string;
  label: string;
  authorAgent: AgentId | 'user';
  timestamp: string;
  filesCount: number;
  files: ProjectFile[];
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd?: number;
  reportedCostUsd?: number;
  source?: 'provider';
  partial?: boolean;
}

export type AIModelCostClass = 'free' | 'trial' | 'paid' | 'local' | 'unverified';

export interface AIModelDetails {
  id: string;
  spec: string;
  provider: string;
  tier: 0 | 1 | 2;
  roles: string[];
  vision?: boolean;
  structured?: boolean;
  toolCalling?: boolean;
  streaming?: boolean;
  contextWindow?: number;
  price?: { input: number; output: number };
  costClass: AIModelCostClass;
  pricingVerified: boolean;
  catalogSource?: 'provider' | 'manual';
}

export interface AIProviderSummary {
  id: string;
  name: string;
  driver: string;
  baseUrl?: string;
  local?: boolean;
  requiresApiKey: boolean;
  requiresCustomUrl?: boolean;
  notes?: string;
  configured: boolean;
  credentialSource: 'managed' | 'environment' | null;
  managedSettings: boolean;
  hasCredential: boolean;
  manualModels: string[];
  allowProjectData: boolean;
  health: { state: string; latencyMs?: number };
}

export interface AIProviderPreferences {
  freeOnly: boolean;
  agentModels: Record<string, string>;
}

export interface AIProviderAnalytics {
  requests: number;
  successes: number;
  failures: number;
  rateLimitErrors: number;
  fallbackEvents: number;
  inputTokens: number;
  outputTokens: number;
  actualCostUsd: number;
  estimatedCostUsd: number;
  providers: Array<{
    providerId: string;
    requests: number;
    successes: number;
    failures: number;
    rateLimitErrors: number;
    fallbackEvents: number;
    inputTokens: number;
    outputTokens: number;
    actualCostUsd: number;
    estimatedCostUsd: number;
    averageResponseMs: number;
  }>;
  models: Array<{
    providerId: string;
    modelId: string;
    requests: number;
    successes: number;
    failures: number;
    rateLimitErrors: number;
    fallbackEvents: number;
    inputTokens: number;
    outputTokens: number;
    actualCostUsd: number;
    estimatedCostUsd: number;
    costAvailable: boolean;
    averageResponseMs: number;
    lastUsedAt?: string;
    lastError?: string;
  }>;
  errors: Array<{ providerId: string; modelId: string; timestamp: string; status?: number; message: string }>;
  since?: string;
}

export interface PrdArtifact {
  appName: string;
  tagline: string;
  summary: string;
  features: string[];
  userFlows: string[];
  constraints: string[];
}

export interface DesignSystemArtifact {
  direction?: z.infer<typeof VisualDirectionSchema>;
  palette: {
    background: string;
    surface: string;
    primary: string;
    accent: string;
    text: string;
  };
  typography: {
    displayFont: string;
    bodyFont: string;
    monoFont: string;
  };
  spacingScale: string;
  components: string[];
}

export interface ArchitectureArtifact {
  backendRequired?: boolean;
  fileTree: string[];
  dependencies: Record<string, string>;
  dataModels: Array<{
    name: string;
    fields: string[];
  }>;
  interfaces: string[];
}

export interface ProjectState {
  id: string;
  name: string;
  description: string;
  prompt: string;
  stack: string[];
  model: string;
  status: ProjectStatus;
  createdAt: string;
  updatedAt: string;
  revision?: string;
  prd?: PrdArtifact;
  designSystem?: DesignSystemArtifact;
  architecture?: ArchitectureArtifact;
  files: ProjectFile[];
  logs: AgentEvent[];
  versions?: ProjectVersion[];
  usage?: TokenUsage;
  retryCount: number;
  escalated?: boolean;
  quality?: QualityReport;
}

export interface PatchItem {
  path: string;
  search: string;
  replace: string;
  explanation: string;
}

export interface PatchResult {
  summary: string;
  rootCause: string;
  patches: PatchItem[];
  updatedFiles: ProjectFile[];
}

export interface AgentConfig {
  id: AgentId;
  name: string;
  role: string;
  systemPrompt: string;
  model: string;
  temperature: number;
}

export interface KnowledgeArticle {
  id: string;
  title: string;
  category: 'Architecture' | 'State' | 'DevOps' | 'AI Models' | 'Design' | 'Security';
  readTime: string;
  summary: string;
  markdown: string;
}

export interface TemplateItem {
  id: string;
  title: string;
  category: 'Web App' | 'Internal Tool' | 'DB Dashboard' | 'Analytics' | 'Workflow';
  description: string;
  stack: string[];
  prompt: string;
  files: ProjectFile[];
}

export interface ServerCapabilities {
  hasGeminiKey: boolean;
  hasNvidiaKey?: boolean;
  providers?: string[];
  hasSupabase: boolean;
  defaultModel: string;
  persistenceMode: 'supabase' | 'local-file';
}

export interface AttachmentPayload {
  id?: string;
  name: string;
  kind: 'image' | 'text';
  mimeType: string;
  data: string;
}

export interface BundleResponse {
  ok: boolean;
  js?: string;
  css?: string;
  errors?: Array<{
    file: string;
    line: number;
    column: number;
    text: string;
  }>;
}
