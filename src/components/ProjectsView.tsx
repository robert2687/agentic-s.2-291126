import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Download,
  FolderOpen,
  Github,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import type { ProjectStatus } from '../../shared/types';
import { exportZip } from '../lib/projectIO';
import { formatRelativeTime } from '../lib/utils';
import { toProjectFiles } from '../services/webcontainer';
import { useStudioStore } from '../store/useStudioStore';
import { GitHubPanel } from './GitHubPanel';
import { ProjectToolbar } from './ProjectToolbar';
import { Badge, Button, Card, Input, Modal } from './ui/primitives';

const STATUS_BADGE_VARIANT: Record<ProjectStatus, 'success' | 'warning' | 'info' | 'danger'> = {
  Live: 'success',
  Ready: 'info',
  Building: 'warning',
  Error: 'danger',
};

export function ProjectsView() {
  const projects = useStudioStore((s) => s.projects);
  const openProject = useStudioStore((s) => s.openProject);
  const deleteProject = useStudioStore((s) => s.deleteProject);
  const setActiveNav = useStudioStore((s) => s.setActiveNav);
  const importProjectFromFiles = useStudioStore((s) => s.importProjectFromFiles);

  const [query, setQuery] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [githubModalOpen, setGithubModalOpen] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.stack.some((s) => s.toLowerCase().includes(q))
    );
  }, [projects, query]);

  return (
    <div className="p-6 lg:p-10 max-w-6xl mx-auto space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
            Projects
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Manage generated applications, import local Vite/React projects, or export ready-to-run ZIPs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ProjectToolbar
            files={{}}
            projectName="agentic-project"
            showExport={false}
            onImport={(files, meta) => {
              setImportError(null);
              void importProjectFromFiles(
                files,
                meta?.name ?? '',
                meta?.source ?? 'Local Archive'
              );
            }}
            onError={setImportError}
          />

          <Button variant="outline" size="md" onClick={() => setGithubModalOpen(true)}>
            <Github className="w-4 h-4" />
            Clone GitHub
          </Button>

          <Button variant="primary" size="md" onClick={() => setActiveNav('home')}>
            <Plus className="w-4 h-4" />
            New Project
          </Button>
        </div>
      </header>

      {importError && (
        <div className="rounded-lg bg-rose-950/50 border border-rose-800/70 px-4 py-3 flex items-center justify-between gap-3 text-xs text-rose-200">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{importError}</span>
          </div>
          <button
            type="button"
            onClick={() => setImportError(null)}
            className="text-rose-300 hover:text-white cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="relative max-w-md">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search projects by name, description, or stack..."
          className="pl-9"
        />
      </div>

      {filtered.length === 0 ? (
        <Card className="p-10 text-center space-y-3">
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {projects.length === 0
              ? 'No projects created yet. Generate an application or import a local Vite/React ZIP or folder.'
              : 'No projects match your current search filter.'}
          </p>
          <Button variant="primary" size="sm" onClick={() => setActiveNav('home')}>
            <Plus className="w-3.5 h-3.5" />
            New Project
          </Button>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((project) => (
            <Card
              key={project.id}
              className="p-5 flex flex-col justify-between gap-4 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white leading-snug">
                    {project.name}
                  </h2>
                  <Badge variant={STATUS_BADGE_VARIANT[project.status]}>{project.status}</Badge>
                </div>

                <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-3 leading-relaxed">
                  {project.description}
                </p>

                <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  <span>{formatRelativeTime(project.updatedAt)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{project.files.length} files</span>
                  <span aria-hidden="true">·</span>
                  <span className="truncate">{project.model}</span>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <Button
                  variant="secondary"
                  size="sm"
                  className="flex-1"
                  onClick={() => openProject(project.id)}
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  Open Session
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Export ${project.name} as ZIP`}
                  title="Export ZIP"
                  onClick={() => exportZip(toProjectFiles(project.files), project.name)}
                  className="text-slate-400 hover:text-blue-400"
                >
                  <Download className="w-3.5 h-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Delete ${project.name}`}
                  onClick={() => deleteProject(project.id)}
                  className="text-slate-400 hover:text-rose-500"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}
      <Modal
        open={githubModalOpen}
        onClose={() => setGithubModalOpen(false)}
        title="Clone from GitHub"
        description="Import a Vite or React repository from GitHub into Agentic Studio."
      >
        <GitHubPanel
          initialTab="clone"
          onCloned={() => setGithubModalOpen(false)}
        />
      </Modal>
    </div>
  );
}
