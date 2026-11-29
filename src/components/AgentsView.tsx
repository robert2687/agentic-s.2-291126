import React, { useEffect, useState } from 'react';
import { Bot, Check, RotateCcw } from 'lucide-react';
import type { AgentConfig, AgentId } from '../../shared/types';
import { useStudioStore } from '../store/useStudioStore';
import { Button, Card, Textarea } from './ui/primitives';

export function AgentsView() {
  const agents = useStudioStore((s) => s.agents);
  const availableModels = useStudioStore((s) => s.availableModels);
  const updateAgentConfig = useStudioStore((s) => s.updateAgentConfig);
  const resetAgentConfigs = useStudioStore((s) => s.resetAgentConfigs);

  const [drafts, setDrafts] = useState<Record<string, AgentConfig>>({});
  const [savedId, setSavedId] = useState<AgentId | null>(null);

  useEffect(() => {
    const map: Record<string, AgentConfig> = {};
    for (const a of agents) {
      map[a.id] = { ...a };
    }
    setDrafts(map);
  }, [agents]);

  const handleSave = async (id: AgentId) => {
    const draft = drafts[id];
    if (!draft) return;
    await updateAgentConfig(id, {
      systemPrompt: draft.systemPrompt,
      model: draft.model,
      temperature: draft.temperature,
    });
    setSavedId(id);
    setTimeout(() => setSavedId(null), 2000);
  };

  return (
    <div className="p-6 lg:p-10 max-w-5xl mx-auto space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
            Agents
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Configure system instructions, Gemini model routing, and sampling temperature per
            pipeline node.
          </p>
        </div>

        <Button variant="outline" size="sm" onClick={() => resetAgentConfigs()}>
          <RotateCcw className="w-3.5 h-3.5" />
          Reset Defaults
        </Button>
      </header>

      <div className="space-y-4">
        {agents.map((agent) => {
          const draft = drafts[agent.id] ?? agent;
          return (
            <Card key={agent.id} className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-md bg-blue-600/15 text-blue-500">
                    <Bot className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                      {agent.name}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">{agent.role}</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <select
                    aria-label={`${agent.name} model`}
                    value={draft.model}
                    onChange={(e) =>
                      setDrafts((prev) => ({
                        ...prev,
                        [agent.id]: { ...draft, model: e.target.value },
                      }))
                    }
                    className="h-9 rounded-md bg-slate-100 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 px-2.5 text-xs text-slate-900 dark:text-slate-100"
                  >
                    {availableModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>

                  <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                    <span>Temp</span>
                    <input
                      type="number"
                      min={0}
                      max={1.5}
                      step={0.1}
                      value={draft.temperature}
                      onChange={(e) =>
                        setDrafts((prev) => ({
                          ...prev,
                          [agent.id]: { ...draft, temperature: Number(e.target.value) || 0 },
                        }))
                      }
                      className="w-16 h-9 rounded-md bg-slate-100 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 px-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                    />
                  </label>

                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => handleSave(agent.id)}
                  >
                    {savedId === agent.id ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        Saved
                      </>
                    ) : (
                      'Save Config'
                    )}
                  </Button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  System Prompt
                </label>
                <Textarea
                  rows={3}
                  value={draft.systemPrompt}
                  onChange={(e) =>
                    setDrafts((prev) => ({
                      ...prev,
                      [agent.id]: { ...draft, systemPrompt: e.target.value },
                    }))
                  }
                  className="font-mono text-xs leading-relaxed"
                />
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
