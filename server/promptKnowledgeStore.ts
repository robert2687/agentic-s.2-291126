import fs from 'fs';
import path from 'path';
import { randomUUID } from 'node:crypto';
import { studioAccount } from './access.js';

export interface PromptVersion {
  version: number;
  content: string;
  variables: string[];
  createdAt: string;
  note?: string;
}

export interface PromptRecord {
  id: string;
  name: string;
  description: string;
  content: string;
  variables: string[];
  tags: string[];
  version: number;
  createdAt: string;
  updatedAt: string;
  versions: PromptVersion[];
}

export interface KnowledgeDocument {
  id: string;
  projectId: string;
  title: string;
  type: 'Documentation' | 'Architecture Decision' | 'Technical Requirement' |
    'Approved Design Decision' | 'Development Guideline' | 'Testing Result' |
    'Implementation Note';
  content: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  permissions: string[];
}

export interface PromptAssignment {
  agentId: string;
  promptId: string;
  promptVersion: number;
  kind: 'System Instructions' | 'Task Instructions' | 'Tool Instructions' |
    'Output Format' | 'Safety Constraints';
  updatedAt: string;
}

interface PromptKnowledgeData {
  prompts: PromptRecord[];
  documents: KnowledgeDocument[];
  assignments: PromptAssignment[];
  tests: Array<Record<string, unknown>>;
}

function dataDir() {
  return path.resolve(process.env.STUDIO_DATA_DIR ?? '.data');
}

function storePath() {
  const account = studioAccount.getStore();
  return path.join(dataDir(), account ? `prompt-knowledge-${account}.json` : 'prompt-knowledge.json');
}

function now() {
  return new Date().toISOString();
}

function empty(): PromptKnowledgeData {
  return { prompts: [], documents: [], assignments: [], tests: [] };
}

function read(): PromptKnowledgeData {
  try {
    fs.mkdirSync(dataDir(), { recursive: true });
    if (!fs.existsSync(storePath())) return empty();
    return { ...empty(), ...(JSON.parse(fs.readFileSync(storePath(), 'utf8')) as Partial<PromptKnowledgeData>) };
  } catch {
    return empty();
  }
}

function write(data: PromptKnowledgeData) {
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(storePath(), JSON.stringify(data, null, 2));
}

function variablesIn(content: string) {
  return Array.from(new Set(Array.from(content.matchAll(/\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g), (m) => m[1])));
}

export const promptKnowledgeStore = {
  listPrompts() { return read().prompts; },
  getPrompt(id: string) { return read().prompts.find((prompt) => prompt.id === id); },
  createPrompt(input: { name: string; description?: string; content: string; tags?: string[] }) {
    const data = read();
    const timestamp = now();
    const variables = variablesIn(input.content);
    const prompt: PromptRecord = {
      id: `prompt-${randomUUID()}`,
      name: input.name,
      description: input.description ?? '',
      content: input.content,
      variables,
      tags: input.tags ?? [],
      version: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
      versions: [{ version: 1, content: input.content, variables, createdAt: timestamp }],
    };
    data.prompts.push(prompt);
    write(data);
    return prompt;
  },
  updatePrompt(id: string, input: { name?: string; description?: string; content?: string; tags?: string[]; note?: string }) {
    const data = read();
    const prompt = data.prompts.find((item) => item.id === id);
    if (!prompt) return null;
    const contentChanged = input.content !== undefined && input.content !== prompt.content;
    if (input.name !== undefined) prompt.name = input.name;
    if (input.description !== undefined) prompt.description = input.description;
    if (input.tags !== undefined) prompt.tags = input.tags;
    if (contentChanged) {
      prompt.content = input.content as string;
      prompt.variables = variablesIn(prompt.content);
      prompt.version += 1;
      prompt.versions.push({
        version: prompt.version,
        content: prompt.content,
        variables: prompt.variables,
        createdAt: now(),
        note: input.note,
      });
    }
    prompt.updatedAt = now();
    write(data);
    return prompt;
  },
  duplicatePrompt(id: string) {
    const data = read();
    const source = data.prompts.find((prompt) => prompt.id === id);
    if (!source) return null;
    const timestamp = now();
    const duplicate: PromptRecord = {
      ...source,
      id: `prompt-${randomUUID()}`,
      name: `${source.name} (Copy)`,
      createdAt: timestamp,
      updatedAt: timestamp,
      version: 1,
      versions: [{ version: 1, content: source.content, variables: [...source.variables], createdAt: timestamp }],
    };
    data.prompts.push(duplicate);
    write(data);
    return duplicate;
  },
  deletePrompt(id: string) {
    const data = read();
    const before = data.prompts.length;
    data.prompts = data.prompts.filter((prompt) => prompt.id !== id);
    data.assignments = data.assignments.filter((assignment) => assignment.promptId !== id);
    write(data);
    return before !== data.prompts.length;
  },
  restorePromptVersion(id: string, version: number) {
    const data = read();
    const prompt = data.prompts.find((item) => item.id === id);
    const snapshot = prompt?.versions.find((item) => item.version === version);
    if (!prompt || !snapshot) return null;
    prompt.content = snapshot.content;
    prompt.variables = [...snapshot.variables];
    prompt.version += 1;
    prompt.updatedAt = now();
    prompt.versions.push({
      version: prompt.version,
      content: prompt.content,
      variables: prompt.variables,
      createdAt: prompt.updatedAt,
      note: `Restored version ${version}`,
    });
    write(data);
    return prompt;
  },
  listDocuments(projectId: string) {
    const account = studioAccount.getStore();
    const scope = account ? account : '*';
    return read().documents.filter((document) =>
      document.projectId === projectId &&
      (document.permissions.includes(scope) || document.permissions.includes('*'))
    );
  },
  upsertDocument(input: Partial<KnowledgeDocument> & { projectId: string; title: string; content: string; type: KnowledgeDocument['type'] }) {
    const data = read();
    const timestamp = now();
    if (input.id) {
      const document = data.documents.find((item) => item.id === input.id && item.projectId === input.projectId);
      if (!document) return null;
      document.title = input.title;
      document.content = input.content;
      document.type = input.type;
      document.permissions = input.permissions?.length ? input.permissions : document.permissions;
      document.version += 1;
      document.updatedAt = timestamp;
      write(data);
      return document;
    }
    const account = studioAccount.getStore();
    const document: KnowledgeDocument = {
      id: `doc-${randomUUID()}`,
      projectId: input.projectId,
      title: input.title,
      type: input.type,
      content: input.content,
      version: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
      permissions: input.permissions?.length ? input.permissions : [account ?? '*'],
    };
    data.documents.push(document);
    write(data);
    return document;
  },
  deleteDocument(id: string, projectId: string) {
    const data = read();
    const before = data.documents.length;
    data.documents = data.documents.filter((document) => !(document.id === id && document.projectId === projectId));
    write(data);
    return before !== data.documents.length;
  },
  searchDocuments(projectId: string, query: string) {
    const normalized = query.trim().toLowerCase();
    return this.listDocuments(projectId).filter((document) =>
      !normalized ||
      `${document.title} ${document.type} ${document.content}`.toLowerCase().includes(normalized)
    ).map((document) => ({
      documentId: document.id,
      source: document.title,
      version: document.version,
      content: document.content.slice(0, 1200),
      permissions: document.permissions,
    }));
  },
  assignments() { return read().assignments; },
  assign(input: Omit<PromptAssignment, 'updatedAt'>) {
    const data = read();
    data.assignments = data.assignments.filter((assignment) =>
      !(assignment.agentId === input.agentId && assignment.kind === input.kind)
    );
    data.assignments.push({ ...input, updatedAt: now() });
    write(data);
    return data.assignments;
  },
  recordTest(test: Record<string, unknown>) {
    const data = read();
    data.tests.push({ id: `test-${randomUUID()}`, createdAt: now(), ...test });
    write(data);
  },
};
