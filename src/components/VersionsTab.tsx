import React from 'react';
import { Clock, GitCommit, Plus, RotateCcw } from 'lucide-react';
import type { ProjectState } from '../../shared/types';
import { formatRelativeTime } from '../lib/utils';
import { useStudioStore } from '../store/useStudioStore';
import { Badge, Button, Card } from './ui/primitives';

export function VersionsTab({ project }: { project: ProjectState }) {
  const createSnapshot = useStudioStore((s) => s.createSnapshot);
  const restoreSnapshot = useStudioStore((s) => s.restoreSnapshot);

  const versions = project.versions ?? [];

  return (
    <div className="flex-1 overflow-y-auto p-6 bg-slate-950 text-slate-100">
      <div className="max-w-3xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <h2 className="text-base font-semibold text-white">Project Version History</h2>
            <p className="text-xs text-slate-400">
              Snapshots are captured automatically after generation, refinements, Patcher fixes, and
              manual saves.
            </p>
          </div>
          <Button variant="primary" size="sm" onClick={() => createSnapshot()}>
            <Plus className="w-3.5 h-3.5" />
            Create Snapshot
          </Button>
        </div>

        {versions.length === 0 ? (
          <Card className="p-8 text-center text-sm text-slate-400 bg-slate-900 border-slate-800">
            No version snapshots saved yet. Click "Create Snapshot" to capture the current files.
          </Card>
        ) : (
          <div className="space-y-3">
            {versions.map((ver, index) => (
              <Card
                key={ver.id}
                className="p-4 bg-slate-900 border-slate-800 flex flex-wrap items-center justify-between gap-4"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <GitCommit className="w-4 h-4 text-blue-400 shrink-0" />
                    <span className="text-sm font-semibold text-white">{ver.label}</span>
                    {index === 0 && <Badge variant="info">Latest</Badge>}
                  </div>
                  <div className="flex items-center gap-2 text-xs text-slate-400 tabular-nums">
                    <span>by {ver.authorAgent}</span>
                    <span>·</span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {formatRelativeTime(ver.timestamp)}
                    </span>
                    <span>·</span>
                    <span>{ver.filesCount} files</span>
                  </div>
                </div>

                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => restoreSnapshot(ver.id)}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Restore
                </Button>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
