import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Clock,
  Eye,
  FileCode2,
  GitCommit,
  GitCompare,
  Plus,
  RotateCcw,
} from 'lucide-react';
import type { ProjectFile, ProjectState, ProjectVersion } from '../../shared/types';
import { cn, formatRelativeTime } from '../lib/utils';
import { useLayoutStore } from '../store/useLayoutStore';
import { useStudioStore } from '../store/useStudioStore';

type HistoryScope = 'file' | 'project';

function countLines(content: string): number {
  if (!content) return 0;
  return content.split('\n').length;
}

function getFileChangeStatus(
  verIndex: number,
  versions: ProjectVersion[],
  filePath: string
): 'created' | 'modified' | 'unchanged' | 'missing' {
  const current = versions[verIndex]?.files.find((f) => f.path === filePath);
  if (!current) return 'missing';
  const older = versions[verIndex + 1]?.files.find((f) => f.path === filePath);
  if (!older) return 'created';
  return older.content === current.content ? 'unchanged' : 'modified';
}

function formatLineDelta(
  currentFile: ProjectFile | undefined,
  olderFile: ProjectFile | undefined
): string | null {
  if (!currentFile) return null;
  const curLines = countLines(currentFile.content);
  if (!olderFile) return `+${curLines}L`;
  if (olderFile.content === currentFile.content) return null;
  const diff = curLines - countLines(olderFile.content);
  if (diff === 0) return 'edited';
  return diff > 0 ? `+${diff}L` : `${diff}L`;
}

export function FileVersionHistorySidebar({ project }: { project: ProjectState }) {
  const createSnapshot = useStudioStore((s) => s.createSnapshot);
  const restoreSnapshot = useStudioStore((s) => s.restoreSnapshot);
  const restoreFileSnapshot = useStudioStore((s) => s.restoreFileSnapshot);

  const selectedFilePath = useLayoutStore((s) => s.selectedFilePath);
  const setSelectedFilePath = useLayoutStore((s) => s.setSelectedFilePath);
  const inspectedVersionId = useLayoutStore((s) => s.inspectedVersionId);
  const setInspectedVersionId = useLayoutStore((s) => s.setInspectedVersionId);
  const setVersionViewMode = useLayoutStore((s) => s.setVersionViewMode);
  const setCenterTab = useLayoutStore((s) => s.setCenterTab);

  const [scope, setScope] = useState<HistoryScope>('file');
  const [changedOnly, setChangedOnly] = useState(false);
  const [expandedVersionId, setExpandedVersionId] = useState<string | null>(null);

  const versions = project.versions ?? [];

  // Collect all known file paths (current workspace + historical snapshots)
  const allKnownPaths = useMemo(() => {
    const currentSet = new Set(project.files.map((f) => f.path));
    const historicalOnly = new Set<string>();
    for (const ver of versions) {
      for (const f of ver.files) {
        if (!currentSet.has(f.path)) historicalOnly.add(f.path);
      }
    }
    return {
      current: project.files.map((f) => f.path),
      historicalOnly: Array.from(historicalOnly).sort(),
    };
  }, [project.files, versions]);

  const fallbackPath =
    project.files.find((f) => f.path === 'src/App.tsx')?.path ??
    project.files.find((f) => f.path === 'src/App.jsx')?.path ??
    project.files[0]?.path ??
    allKnownPaths.historicalOnly[0] ??
    '';

  const activeFilePath =
    allKnownPaths.current.includes(selectedFilePath) ||
    allKnownPaths.historicalOnly.includes(selectedFilePath)
      ? selectedFilePath
      : fallbackPath;

  const currentLiveFile = project.files.find((f) => f.path === activeFilePath);

  const fileTimeline = useMemo(() => {
    return versions.map((ver, idx) => {
      const fileInVer = ver.files.find((f) => f.path === activeFilePath);
      const olderFile = versions[idx + 1]?.files.find((f) => f.path === activeFilePath);
      const changeStatus = getFileChangeStatus(idx, versions, activeFilePath);
      const matchesCurrent =
        Boolean(fileInVer && currentLiveFile && fileInVer.content === currentLiveFile.content);
      const lineCount = fileInVer ? countLines(fileInVer.content) : 0;
      const delta = formatLineDelta(fileInVer, olderFile);
      return {
        ver,
        fileInVer,
        changeStatus,
        matchesCurrent,
        lineCount,
        delta,
      };
    });
  }, [versions, activeFilePath, currentLiveFile]);

  const hasUnchangedEntries = fileTimeline.some(
    (item) => item.changeStatus === 'unchanged' || item.changeStatus === 'missing'
  );

  const visibleTimeline = changedOnly
    ? fileTimeline.filter(
        (item) => item.changeStatus === 'created' || item.changeStatus === 'modified'
      )
    : fileTimeline;

  const handleInspectFileVersion = (versionId: string, filePath: string, mode: 'diff' | 'snapshot' = 'diff') => {
    setSelectedFilePath(filePath);
    setInspectedVersionId(versionId);
    setVersionViewMode(mode);
    setCenterTab('code');
  };

  const handleRevertFile = (versionId: string, filePath: string) => {
    restoreFileSnapshot(versionId, filePath);
    setSelectedFilePath(filePath);
    setInspectedVersionId(null);
    setCenterTab('code');
  };

  const handleExitInspection = () => {
    setInspectedVersionId(null);
    setCenterTab('code');
  };

  return (
    <div className="space-y-2.5 text-xs">
      {/* Scope switch + Checkpoint button */}
      <div className="flex items-center justify-between gap-1.5">
        <div className="inline-flex items-center rounded bg-slate-950 border border-slate-800 p-0.5">
          <button
            type="button"
            onClick={() => setScope('file')}
            className={cn(
              'px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer transition-colors',
              scope === 'file' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200'
            )}
          >
            File
          </button>
          <button
            type="button"
            onClick={() => setScope('project')}
            className={cn(
              'px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer transition-colors',
              scope === 'project' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200'
            )}
          >
            All
          </button>
        </div>

        <button
          type="button"
          onClick={() => createSnapshot()}
          title="Create a checkpoint of all current files"
          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-950 border border-slate-800 text-[11px] text-blue-400 hover:text-blue-300 hover:border-slate-700 cursor-pointer"
        >
          <Plus className="w-3 h-3" />
          Checkpoint
        </button>
      </div>

      {/* Inspecting indicator */}
      {inspectedVersionId && (
        <div className="flex items-center justify-between gap-2 rounded bg-blue-950/40 border border-blue-500/40 px-2 py-1.5 text-[11px]">
          <span className="text-blue-200 truncate">Inspecting snapshot</span>
          <button
            type="button"
            onClick={handleExitInspection}
            className="text-blue-300 hover:text-white font-medium shrink-0 cursor-pointer"
          >
            Live editor
          </button>
        </div>
      )}

      {scope === 'file' ? (
        <div className="space-y-2">
          {/* File selector */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span className="font-medium text-slate-300">File History</span>
              {hasUnchangedEntries && (
                <button
                  type="button"
                  onClick={() => setChangedOnly((v) => !v)}
                  className={cn(
                    'text-[10px] px-1.5 py-0.5 rounded border cursor-pointer transition-colors',
                    changedOnly
                      ? 'bg-blue-600/20 border-blue-500/40 text-blue-300'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                  )}
                >
                  {changedOnly ? 'Changed only' : 'Show all'}
                </button>
              )}
            </div>

            <select
              aria-label="Select file for version history"
              value={activeFilePath}
              onChange={(e) => {
                setSelectedFilePath(e.target.value);
              }}
              className="w-full h-7 rounded bg-slate-950 border border-slate-800 px-2 font-mono text-[11px] text-slate-200 focus:outline-none focus:border-blue-500 truncate"
            >
              {allKnownPaths.current.map((path) => (
                <option key={path} value={path}>
                  {path}
                </option>
              ))}
              {allKnownPaths.historicalOnly.map((path) => (
                <option key={path} value={path}>
                  {path} (deleted)
                </option>
              ))}
            </select>
          </div>

          {/* File version timeline */}
          {versions.length === 0 ? (
            <p className="text-slate-500 px-1 py-2">
              No snapshots recorded yet. Click Checkpoint or run an agent to capture file history.
            </p>
          ) : visibleTimeline.length === 0 ? (
            <p className="text-slate-500 px-1 py-2">
              No changes recorded for this file across snapshots.
            </p>
          ) : (
            <div className="space-y-1.5">
              {visibleTimeline.map(({ ver, fileInVer, changeStatus, matchesCurrent, lineCount, delta }) => {
                const isInspecting = inspectedVersionId === ver.id;
                return (
                  <div
                    key={ver.id}
                    onClick={() => {
                      if (fileInVer) {
                        handleInspectFileVersion(ver.id, activeFilePath, 'diff');
                      }
                    }}
                    className={cn(
                      'rounded border p-2 space-y-1.5 transition-colors',
                      fileInVer ? 'cursor-pointer' : 'opacity-65',
                      isInspecting
                        ? 'bg-blue-950/35 border-blue-500/60'
                        : 'bg-slate-950 border-slate-800 hover:border-slate-700'
                    )}
                  >
                    <div className="flex items-start justify-between gap-1.5">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-200 truncate flex items-center gap-1">
                          <GitCommit className="w-3 h-3 text-blue-400 shrink-0" />
                          <span className="truncate">{ver.label}</span>
                        </div>
                      </div>
                      <span
                        className={cn(
                          'shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium border',
                          matchesCurrent
                            ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                            : changeStatus === 'created'
                              ? 'bg-sky-500/10 text-sky-300 border-sky-500/30'
                              : changeStatus === 'modified'
                                ? 'bg-amber-500/10 text-amber-300 border-amber-500/30'
                                : changeStatus === 'missing'
                                  ? 'bg-slate-800 text-slate-400 border-slate-700'
                                  : 'bg-slate-900 text-slate-400 border-slate-800'
                        )}
                      >
                        {matchesCurrent
                          ? 'Current'
                          : changeStatus === 'created'
                            ? 'Created'
                            : changeStatus === 'modified'
                              ? 'Modified'
                              : changeStatus === 'missing'
                                ? 'Absent'
                                : 'Same'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[10px] text-slate-500 tabular-nums">
                      <span className="inline-flex items-center gap-1 truncate">
                        <Clock className="w-3 h-3 shrink-0" />
                        {formatRelativeTime(ver.timestamp)} · {ver.authorAgent}
                      </span>
                      {fileInVer && (
                        <span className="font-mono shrink-0">
                          {lineCount}L{delta ? ` (${delta})` : ''}
                        </span>
                      )}
                    </div>

                    {fileInVer && (
                      <div className="flex items-center justify-between gap-2 pt-0.5 border-t border-slate-800/70">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleInspectFileVersion(ver.id, activeFilePath, 'diff');
                            }}
                            className="inline-flex items-center gap-1 text-[11px] text-slate-300 hover:text-white cursor-pointer"
                            title="Compare this version with current code"
                          >
                            <GitCompare className="w-3 h-3 text-blue-400" />
                            Diff
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleInspectFileVersion(ver.id, activeFilePath, 'snapshot');
                            }}
                            className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-white cursor-pointer"
                            title="View snapshot source code"
                          >
                            <Eye className="w-3 h-3" />
                            View
                          </button>
                        </div>

                        {!matchesCurrent && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRevertFile(ver.id, activeFilePath);
                            }}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-400 hover:text-blue-300 cursor-pointer"
                            title={`Revert ${activeFilePath} to this version`}
                          >
                            <RotateCcw className="w-3 h-3" />
                            Revert
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-1.5">
          {versions.length === 0 ? (
            <p className="text-slate-500 px-1 py-2">No snapshots recorded yet.</p>
          ) : (
            versions.map((ver, idx) => {
              const isExpanded = expandedVersionId === ver.id;
              const olderVer = versions[idx + 1];
              return (
                <div
                  key={ver.id}
                  className="rounded bg-slate-950 border border-slate-800 p-2 space-y-1.5"
                >
                  <button
                    type="button"
                    onClick={() => setExpandedVersionId(isExpanded ? null : ver.id)}
                    className="w-full flex items-center justify-between gap-1 text-left cursor-pointer"
                  >
                    <span className="font-medium text-slate-200 truncate flex items-center gap-1">
                      {isExpanded ? (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      )}
                      <span className="truncate">{ver.label}</span>
                    </span>
                    <span className="text-[10px] font-mono text-slate-500 shrink-0 tabular-nums">
                      {ver.filesCount}f
                    </span>
                  </button>

                  <div className="flex items-center justify-between text-[10px] text-slate-500 tabular-nums pl-4">
                    <span className="inline-flex items-center gap-1 truncate">
                      <Clock className="w-3 h-3 shrink-0" />
                      {formatRelativeTime(ver.timestamp)} · {ver.authorAgent}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        restoreSnapshot(ver.id);
                        setInspectedVersionId(null);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] text-blue-400 hover:text-blue-300 cursor-pointer shrink-0"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Restore All
                    </button>
                  </div>

                  {isExpanded && (
                    <div className="mt-1 pt-1.5 border-t border-slate-800/80 space-y-1 pl-2">
                      {ver.files.map((f) => {
                        const liveMatch = project.files.find((lf) => lf.path === f.path);
                        const differsFromLive = !liveMatch || liveMatch.content !== f.content;
                        const olderFile = olderVer?.files.find((of) => of.path === f.path);
                        const changedInVer = !olderFile || olderFile.content !== f.content;
                        const isInspectingThis =
                          inspectedVersionId === ver.id && selectedFilePath === f.path;
                        return (
                          <div
                            key={f.path}
                            className={cn(
                              'flex items-center justify-between gap-1 rounded px-1.5 py-1 text-[11px] font-mono',
                              isInspectingThis
                                ? 'bg-blue-600/20 text-blue-200'
                                : 'hover:bg-slate-900 text-slate-300'
                            )}
                          >
                            <button
                              type="button"
                              onClick={() => handleInspectFileVersion(ver.id, f.path, 'diff')}
                              className="flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer"
                              title={`Inspect ${f.path} in ${ver.label}`}
                            >
                              <FileCode2 className="w-3 h-3 shrink-0 text-slate-500" />
                              <span className="truncate">{f.path}</span>
                              {changedInVer && (
                                <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" title="Modified in this snapshot" />
                              )}
                            </button>
                            {differsFromLive && (
                              <button
                                type="button"
                                onClick={() => handleRevertFile(ver.id, f.path)}
                                title={`Revert ${f.path} to this snapshot`}
                                className="p-0.5 text-blue-400 hover:text-blue-300 shrink-0 cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
