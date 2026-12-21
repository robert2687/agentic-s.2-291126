import { useEffect, useMemo, useState } from 'react';
import { Copy, GitCompare, Plus, RotateCcw, Search, Trash2 } from 'lucide-react';
import { studioFetch } from '../lib/studioAccount';
import { useStudioStore } from '../store/useStudioStore';
import { Badge, Button, Card, Input, Textarea } from './ui/primitives';

interface PromptVersion {
  version: number;
  content: string;
  variables: string[];
  createdAt: string;
  note?: string;
}

interface PromptRecord {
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

interface KnowledgeDocument {
  id: string;
  projectId: string;
  title: string;
  type: string;
  content: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  permissions: string[];
}

const DOCUMENT_TYPES = [
  'Documentation',
  'Architecture Decision',
  'Technical Requirement',
  'Approved Design Decision',
  'Development Guideline',
  'Testing Result',
  'Implementation Note',
];

const ASSIGNMENT_KINDS = [
  'System Instructions',
  'Task Instructions',
  'Tool Instructions',
  'Output Format',
  'Safety Constraints',
];

export function KnowledgeBaseView() {
  const activeProjectId = useStudioStore((s) => s.activeProjectId);
  const projects = useStudioStore((s) => s.projects);
  const agents = useStudioStore((s) => s.agents);
  const [tab, setTab] = useState<'prompts' | 'knowledge' | 'context' | 'testing'>('prompts');
  const [prompts, setPrompts] = useState<PromptRecord[]>([]);
  const [documents, setDocuments] = useState<KnowledgeDocument[]>([]);
  const [search, setSearch] = useState('');
  const [selectedPromptId, setSelectedPromptId] = useState<string | null>(null);
  const [promptDraft, setPromptDraft] = useState({ name: '', description: '', content: '', tags: '' });
  const [compareVersions, setCompareVersions] = useState<[number, number]>([1, 1]);
  const [docDraft, setDocDraft] = useState({ title: '', type: 'Documentation', content: '' });
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [contextDocs, setContextDocs] = useState<string[]>([]);
  const [tokenBudget, setTokenBudget] = useState(8000);
  const [testModel, setTestModel] = useState('');
  const [testVariables, setTestVariables] = useState('{}');
  const [testResult, setTestResult] = useState<any>(null);
  const [error, setError] = useState('');

  const projectId = activeProjectId ?? projects[0]?.id ?? '';

  async function loadPrompts() {
    const res = await studioFetch('/api/prompts');
    if (res.ok) setPrompts((await res.json()).prompts ?? []);
  }

  async function loadDocuments() {
    if (!projectId) return;
    const res = await studioFetch(`/api/knowledge/${encodeURIComponent(projectId)}`);
    if (res.ok) setDocuments((await res.json()).documents ?? []);
  }

  useEffect(() => {
    void loadPrompts();
  }, []);

  useEffect(() => {
    void loadDocuments();
  }, [projectId]);

  const filteredPrompts = useMemo(() => {
    const query = search.trim().toLowerCase();
    return prompts.filter((prompt) =>
      !query ||
      `${prompt.name} ${prompt.description} ${prompt.tags.join(' ')}`.toLowerCase().includes(query)
    );
  }, [prompts, search]);

  const selectedPrompt = prompts.find((prompt) => prompt.id === selectedPromptId) ?? null;
  const selectedDocument = documents.find((document) => document.id === selectedDocId) ?? null;

  async function savePrompt() {
    setError('');
    if (!promptDraft.name.trim() || !promptDraft.content.trim()) {
      setError('Prompt name and content are required.');
      return;
    }
    const payload = {
      name: promptDraft.name,
      description: promptDraft.description,
      content: promptDraft.content,
      tags: promptDraft.tags.split(',').map((tag) => tag.trim()).filter(Boolean),
    };
    const res = await studioFetch(selectedPrompt ? `/api/prompts/${selectedPrompt.id}` : '/api/prompts', {
      method: selectedPrompt ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      setError((await res.json()).error ?? 'Failed to save prompt');
      return;
    }
    await loadPrompts();
  }

  async function duplicatePrompt(prompt: PromptRecord) {
    await studioFetch(`/api/prompts/${prompt.id}/duplicate`, { method: 'POST' });
    await loadPrompts();
  }

  async function deletePrompt(prompt: PromptRecord) {
    await studioFetch(`/api/prompts/${prompt.id}`, { method: 'DELETE' });
    setSelectedPromptId(null);
    await loadPrompts();
  }

  async function restoreVersion(version: number) {
    if (!selectedPrompt) return;
    await studioFetch(`/api/prompts/${selectedPrompt.id}/restore/${version}`, { method: 'POST' });
    await loadPrompts();
  }

  function editPrompt(prompt: PromptRecord) {
    setSelectedPromptId(prompt.id);
    setPromptDraft({
      name: prompt.name,
      description: prompt.description,
      content: prompt.content,
      tags: prompt.tags.join(', '),
    });
  }

  async function saveDocument() {
    setError('');
    if (!projectId || !docDraft.title.trim() || !docDraft.content.trim()) {
      setError('Select a project and provide document title and content.');
      return;
    }
    const res = await studioFetch(`/api/knowledge/${encodeURIComponent(projectId)}${selectedDocument ? '' : ''}`, {
      method: selectedDocument ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: selectedDocument?.id,
        title: docDraft.title,
        type: docDraft.type,
        content: docDraft.content,
      }),
    });
    if (!res.ok) {
      setError((await res.json()).error ?? 'Failed to save document');
      return;
    }
    await loadDocuments();
  }

  async function deleteDocument(document: KnowledgeDocument) {
    await studioFetch(`/api/knowledge/${encodeURIComponent(projectId)}/${encodeURIComponent(document.id)}`, { method: 'DELETE' });
    setSelectedDocId(null);
    await loadDocuments();
  }

  async function runPromptTest() {
    setError('');
    if (!selectedPrompt || !testModel) {
      setError('Select a prompt and enter a model spec.');
      return;
    }
    let variables: Record<string, unknown>;
    try {
      variables = JSON.parse(testVariables);
    } catch {
      setError('Variables must be valid JSON.');
      return;
    }
    const res = await studioFetch('/api/prompts/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: selectedPrompt.content, model: testModel, variables }),
    });
    const body = await res.json();
    if (!res.ok) setError(body.error ?? 'Prompt test failed');
    setTestResult(body);
  }

  async function assignPrompt(agentId: string, kind: string) {
    if (!selectedPrompt) return;
    await studioFetch('/api/prompt-assignments', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        agentId,
        promptId: selectedPrompt.id,
        promptVersion: selectedPrompt.version,
        kind,
      }),
    });
  }

  const includedText = documents
    .filter((document) => contextDocs.includes(document.id))
    .map((document) => `[${document.title} · ${document.id} · v${document.version}]\n${document.content}`)
    .join('\n\n');
  const estimatedTokens = Math.ceil(includedText.length / 4);

  return (
    <div className="p-6 lg:p-10 max-w-7xl mx-auto space-y-6">
      <header className="border-b border-slate-200 dark:border-slate-800 pb-5">
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-white">Prompt & Knowledge Management</h1>
        <p className="text-sm text-slate-500">Version prompts, manage project knowledge, and compose authorized context.</p>
      </header>

      <div className="flex gap-2 border-b border-slate-200 dark:border-slate-800">
        {(['prompts', 'knowledge', 'context', 'testing'] as const).map((item) => (
          <button key={item} onClick={() => setTab(item)} className={`px-3 py-2 text-sm capitalize ${tab === item ? 'border-b-2 border-blue-500 text-blue-500' : 'text-slate-500'}`}>
            {item}
          </button>
        ))}
      </div>

      {error && <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-500">{error}</div>}

      {tab === 'prompts' && (
        <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-5">
          <div className="space-y-3">
            <div className="relative"><Search className="absolute left-3 top-3 h-4 w-4 text-slate-400" /><Input className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search prompts..." /></div>
            <Button size="sm" onClick={() => { setSelectedPromptId(null); setPromptDraft({ name: '', description: '', content: '', tags: '' }); }}><Plus className="h-4 w-4" />New prompt</Button>
            {filteredPrompts.map((prompt) => (
              <Card key={prompt.id} className={`p-3 cursor-pointer ${selectedPromptId === prompt.id ? 'border-blue-500' : ''}`} onClick={() => editPrompt(prompt)}>
                <div className="flex items-center justify-between gap-2"><b className="text-sm">{prompt.name}</b><Badge>v{prompt.version}</Badge></div>
                <p className="mt-1 text-xs text-slate-500 line-clamp-2">{prompt.description}</p>
                <div className="mt-2 flex gap-1 flex-wrap">{prompt.tags.map((tag) => <Badge key={tag}>{tag}</Badge>)}</div>
              </Card>
            ))}
          </div>

          <Card className="p-5 space-y-4">
            <div className="grid sm:grid-cols-2 gap-3">
              <Input value={promptDraft.name} onChange={(e) => setPromptDraft({ ...promptDraft, name: e.target.value })} placeholder="Prompt name" />
              <Input value={promptDraft.tags} onChange={(e) => setPromptDraft({ ...promptDraft, tags: e.target.value })} placeholder="Tags (comma separated)" />
            </div>
            <Input value={promptDraft.description} onChange={(e) => setPromptDraft({ ...promptDraft, description: e.target.value })} placeholder="Description" />
            <Textarea value={promptDraft.content} onChange={(e) => setPromptDraft({ ...promptDraft, content: e.target.value })} className="min-h-64 font-mono" placeholder="Prompt content. Use {{variable_name}} variables." />
            <div className="flex gap-2 flex-wrap">
              <Button onClick={savePrompt}>{selectedPrompt ? 'Save new version' : 'Create prompt'}</Button>
              {selectedPrompt && <>
                <Button variant="outline" onClick={() => duplicatePrompt(selectedPrompt)}><Copy className="h-4 w-4" />Duplicate</Button>
                <Button variant="danger" onClick={() => deletePrompt(selectedPrompt)}><Trash2 className="h-4 w-4" />Delete</Button>
              </>}
            </div>
            {selectedPrompt && (
              <div className="grid md:grid-cols-2 gap-4 border-t border-slate-200 dark:border-slate-800 pt-4">
                <div>
                  <h3 className="font-medium mb-2">Versions</h3>
                  {selectedPrompt.versions.map((version) => (
                    <div key={version.version} className="flex items-center justify-between rounded border border-slate-200 dark:border-slate-800 px-2 py-1 mb-1">
                      <span className="text-xs">v{version.version}</span>
                      <Button size="sm" variant="ghost" onClick={() => restoreVersion(version.version)}><RotateCcw className="h-3 w-3" />Restore</Button>
                    </div>
                  ))}
                </div>
                <div>
                  <h3 className="font-medium mb-2 flex items-center gap-2"><GitCompare className="h-4 w-4" />Compare versions</h3>
                  <div className="flex gap-2 mb-2">
                    <Input type="number" min={1} value={compareVersions[0]} onChange={(e) => setCompareVersions([Number(e.target.value), compareVersions[1]])} />
                    <Input type="number" min={1} value={compareVersions[1]} onChange={(e) => setCompareVersions([compareVersions[0], Number(e.target.value)])} />
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs font-mono max-h-40 overflow-auto">
                    {[compareVersions[0], compareVersions[1]].map((v, i) => <pre key={i} className="whitespace-pre-wrap border p-2">{selectedPrompt.versions.find((x) => x.version === v)?.content ?? 'Version not found'}</pre>)}
                  </div>
                </div>
                <div className="md:col-span-2">
                  <h3 className="font-medium mb-2">Agent assignment</h3>
                  <div className="grid sm:grid-cols-2 gap-2">
                    {agents.map((agent) => (
                      <div key={agent.id} className="flex gap-2">
                        <span className="w-24 text-sm py-2">{agent.name}</span>
                        <select className="flex-1 rounded border border-slate-300 dark:border-slate-700 bg-transparent px-2" defaultValue="" onChange={(e) => e.target.value && assignPrompt(agent.id, e.target.value)}>
                          <option value="">Assign instruction kind…</option>
                          {ASSIGNMENT_KINDS.map((kind) => <option key={kind} value={kind}>{kind}</option>)}
                        </select>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === 'knowledge' && (
        <div className="grid lg:grid-cols-[320px_1fr] gap-5">
          <div className="space-y-2">
            <Button size="sm" onClick={() => { setSelectedDocId(null); setDocDraft({ title: '', type: 'Documentation', content: '' }); }}><Plus className="h-4 w-4" />New document</Button>
            {documents.map((document) => (
              <Card key={document.id} className={`p-3 cursor-pointer ${selectedDocId === document.id ? 'border-blue-500' : ''}`} onClick={() => { setSelectedDocId(document.id); setDocDraft({ title: document.title, type: document.type, content: document.content }); }}>
                <div className="flex justify-between"><b className="text-sm">{document.title}</b><Badge>v{document.version}</Badge></div>
                <p className="text-xs text-slate-500">{document.type} · {document.id}</p>
              </Card>
            ))}
          </div>
          <Card className="p-5 space-y-3">
            <div className="grid sm:grid-cols-2 gap-3">
              <Input value={docDraft.title} onChange={(e) => setDocDraft({ ...docDraft, title: e.target.value })} placeholder="Document title" />
              <select className="rounded border border-slate-300 dark:border-slate-700 bg-transparent px-3" value={docDraft.type} onChange={(e) => setDocDraft({ ...docDraft, type: e.target.value })}>{DOCUMENT_TYPES.map((type) => <option key={type}>{type}</option>)}</select>
            </div>
            <Textarea value={docDraft.content} onChange={(e) => setDocDraft({ ...docDraft, content: e.target.value })} className="min-h-72" />
            <div className="flex gap-2"><Button onClick={saveDocument}>{selectedDocument ? 'Save document version' : 'Create document'}</Button>{selectedDocument && <Button variant="danger" onClick={() => deleteDocument(selectedDocument)}>Delete</Button>}</div>
          </Card>
        </div>
      )}

      {tab === 'context' && (
        <Card className="p-5 space-y-4">
          <div className="flex items-center gap-3"><label className="text-sm">Token budget</label><Input type="number" className="w-40" value={tokenBudget} onChange={(e) => setTokenBudget(Number(e.target.value))} /></div>
          <div className="grid md:grid-cols-2 gap-3">
            {documents.map((document) => (
              <label key={document.id} className="flex gap-2 rounded border border-slate-200 dark:border-slate-800 p-3">
                <input type="checkbox" checked={contextDocs.includes(document.id)} onChange={(e) => setContextDocs(e.target.checked ? [...contextDocs, document.id] : contextDocs.filter((id) => id !== document.id))} />
                <span><b className="block text-sm">{document.title}</b><span className="text-xs text-slate-500">{document.type} · {document.id} · v{document.version}</span></span>
              </label>
            ))}
          </div>
          <div className="text-sm">Estimated: {estimatedTokens.toLocaleString()} tokens · Budget: {tokenBudget.toLocaleString()} tokens</div>
          {estimatedTokens > tokenBudget && <div className="rounded border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-600">Context truncation warning: selected documents exceed the token budget. Documents are not automatically truncated silently.</div>}
          <Textarea readOnly value={includedText} className="min-h-64 font-mono" />
        </Card>
      )}

      {tab === 'testing' && (
        <Card className="p-5 space-y-4">
          <div className="grid md:grid-cols-2 gap-3">
            <select className="rounded border border-slate-300 dark:border-slate-700 bg-transparent px-3 h-10" value={selectedPromptId ?? ''} onChange={(e) => setSelectedPromptId(e.target.value)}><option value="">Select prompt</option>{prompts.map((prompt) => <option key={prompt.id} value={prompt.id}>{prompt.name}</option>)}</select>
            <Input value={testModel} onChange={(e) => setTestModel(e.target.value)} placeholder="Model spec (provider:model)" />
          </div>
          <Textarea value={testVariables} onChange={(e) => setTestVariables(e.target.value)} className="min-h-24 font-mono" />
          <Button onClick={runPromptTest}>Run objective prompt test</Button>
          {testResult && (
            <div className="grid md:grid-cols-2 gap-4">
              <div><h3 className="font-medium">Response</h3><Textarea readOnly value={testResult.response ?? testResult.error ?? ''} className="min-h-48" /></div>
              <div className="text-sm space-y-1"><b>Objective measurements</b><p>Execution time: {testResult.executionTimeMs ?? '—'} ms</p><pre>{JSON.stringify(testResult.usage, null, 2)}</pre><p className="text-slate-500">AI-generated evaluations are not inferred or fabricated; usage/cost values come from provider response where available.</p></div>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
