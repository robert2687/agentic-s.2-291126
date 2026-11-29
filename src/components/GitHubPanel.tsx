import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  GitBranch,
  GitPullRequest,
  Github,
  KeyRound,
  Loader2,
  LogOut,
  UploadCloud,
  DownloadCloud,
  RefreshCw,
} from 'lucide-react';
import {
  clearToken,
  getLink,
  getToken,
  githubSync,
  setLink,
  setToken as storeMemoryToken,
  type GitHubPushResult,
  type GitHubRepoSummary,
  type RepoLink,
} from '../lib/githubSync';
import { cn } from '../lib/utils';
import type { ProjectFiles } from '../services/webcontainer';
import { useStudioStore } from '../store/useStudioStore';
import { Button, Input } from './ui/primitives';

const makeBranchSlug = () =>
  `agentic/${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}`;

interface GitHubPanelProps {
  /** Optional current workspace files; when present enables Push tab. */
  files?: ProjectFiles;
  projectName?: string;
  initialTab?: 'clone' | 'push';
  onLoad?: (
    files: ProjectFiles,
    meta?: { mode: 'clone' | 'pull'; repo: string; branch: string }
  ) => void | Promise<void>;
  onCloned?: () => void;
}

function parseRepoOwnerAndName(input: string): { owner: string; repo: string } | null {
  const m = input
    .trim()
    .match(/^(?:https?:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/tree\/[\w./-]+)?\/?$/);
  if (!m) return null;
  return { owner: m[1], repo: m[2] };
}

function isSafeGitHubUrl(url?: string): url is string {
  return Boolean(url && url.startsWith('https://github.com/'));
}

export function GitHubPanel({
  files,
  projectName = 'agentic-project',
  initialTab,
  onLoad,
  onCloned,
}: GitHubPanelProps) {
  const importProjectFromFiles = useStudioStore((s) => s.importProjectFromFiles);
  const hasProjectFiles = Boolean(files && Object.keys(files).length > 0);
  const [tab, setTab] = useState<'clone' | 'push'>(
    initialTab ?? (hasProjectFiles ? 'push' : 'clone')
  );

  const initialLink = useMemo(() => getLink(), []);
  const [linkedRepo, setLinkedRepo] = useState<RepoLink | null>(initialLink);

  // Kept in JS/React memory only (never written to localStorage/sessionStorage).
  const [token, setToken] = useState(() => getToken());
  const [tokenInput, setTokenInput] = useState('');
  const [login, setLogin] = useState<string | null>(null);
  const [repos, setRepos] = useState<GitHubRepoSummary[]>([]);
  const [isConnecting, setIsConnecting] = useState(false);

  // Clone form
  const [cloneRepoInput, setCloneRepoInput] = useState(
    initialLink ? `${initialLink.owner}/${initialLink.repo}` : ''
  );
  const [cloneRef, setCloneRef] = useState(initialLink?.branch ?? '');
  const [isCloning, setIsCloning] = useState(false);
  const [isPulling, setIsPulling] = useState(false);
  const [confirmingPull, setConfirmingPull] = useState(false);
  const [cloneSuccess, setCloneSuccess] = useState<string | null>(null);

  // Push form
  const [pushRepoInput, setPushRepoInput] = useState(
    initialLink ? `${initialLink.owner}/${initialLink.repo}` : ''
  );
  const [baseBranch, setBaseBranch] = useState(initialLink?.branch || 'main');
  const [newBranch, setNewBranch] = useState(makeBranchSlug);
  const [commitMessage, setCommitMessage] = useState(
    `feat: update ${projectName} via Agentic Studio`.slice(0, 200)
  );
  const [mirror, setMirror] = useState(false);
  const [openPr, setOpenPr] = useState(true);
  const [prTitle, setPrTitle] = useState('');
  const [isPushing, setIsPushing] = useState(false);
  const [pushResult, setPushResult] = useState<GitHubPushResult | null>(null);

  const [error, setError] = useState<string | null>(null);

  const activeToken = useMemo(() => (token || tokenInput).trim(), [token, tokenInput]);

  useEffect(() => {
    if (!token || login) return;
    let cancelled = false;
    setIsConnecting(true);
    githubSync
      .getMe(token)
      .then((me) => {
        if (cancelled) return;
        setLogin(me.login);
        setRepos(me.repos);
      })
      .catch(() => {
        if (!cancelled) {
          clearToken();
          setToken('');
        }
      })
      .finally(() => {
        if (!cancelled) setIsConnecting(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    const candidate = tokenInput.trim();
    if (!candidate) return;
    setError(null);
    setIsConnecting(true);
    try {
      const me = await githubSync.getMe(candidate);
      storeMemoryToken(candidate);
      setToken(candidate);
      setLogin(me.login);
      setRepos(me.repos);
      if (me.repos[0]) {
        if (!pushRepoInput) {
          setPushRepoInput(me.repos[0].fullName);
          setBaseBranch(me.repos[0].defaultBranch || 'main');
        }
        if (!cloneRepoInput) {
          setCloneRepoInput(me.repos[0].fullName);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to connect GitHub account.');
    } finally {
      setIsConnecting(false);
    }
  };

  const handleDisconnect = () => {
    clearToken();
    setToken('');
    setTokenInput('');
    setLogin(null);
    setRepos([]);
    setPushResult(null);
    setError(null);
  };

  const handleClone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cloneRepoInput.trim()) return;
    setError(null);
    setCloneSuccess(null);
    setIsCloning(true);
    try {
      if (activeToken) storeMemoryToken(activeToken);
      const cloned = await githubSync.cloneRepo({
        repo: cloneRepoInput.trim(),
        ref: cloneRef.trim() || undefined,
        token: activeToken || undefined,
      });
      setLinkedRepo(getLink());
      setPushRepoInput(`${cloned.owner}/${cloned.repo}`);
      setBaseBranch(cloned.branch);
      if (onLoad) {
        await onLoad(cloned.files, {
          mode: 'clone',
          repo: `${cloned.owner}/${cloned.repo}`,
          branch: cloned.branch,
        });
      } else {
        await importProjectFromFiles(
          cloned.files,
          `${cloned.owner}/${cloned.repo}`,
          `GitHub (${cloned.branch})`
        );
      }
      setCloneSuccess(
        `Cloned ${cloned.owner}/${cloned.repo}@${cloned.branch} (${Object.keys(cloned.files).length} files).`
      );
      onCloned?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clone repository.');
    } finally {
      setIsCloning(false);
    }
  };

  const handlePullLatest = async () => {
    if (!linkedRepo) return;
    setConfirmingPull(false);
    setError(null);
    setCloneSuccess(null);
    setIsPulling(true);
    try {
      if (activeToken) storeMemoryToken(activeToken);
      const pulled = await githubSync.cloneRepo({
        repo: `${linkedRepo.owner}/${linkedRepo.repo}`,
        ref: linkedRepo.branch,
        token: activeToken || undefined,
      });
      setLinkedRepo(getLink());
      if (onLoad) {
        await onLoad(pulled.files, {
          mode: 'pull',
          repo: `${pulled.owner}/${pulled.repo}`,
          branch: pulled.branch,
        });
      } else {
        await importProjectFromFiles(
          pulled.files,
          `${pulled.owner}/${pulled.repo}`,
          `GitHub (${pulled.branch})`
        );
      }
      setCloneSuccess(
        `Pulled ${Object.keys(pulled.files).length} files from ${pulled.branch}.`
      );
      onCloned?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to pull latest changes.');
    } finally {
      setIsPulling(false);
    }
  };

  const handleLinkManual = () => {
    const parsed = parseRepoOwnerAndName(pushRepoInput);
    if (!parsed) {
      setError('Enter a valid repository (owner/repo) to link.');
      return;
    }
    setError(null);
    const nextLink: RepoLink = {
      owner: parsed.owner,
      repo: parsed.repo,
      branch: baseBranch.trim() || 'main',
      sha: linkedRepo?.sha ?? '',
    };
    setLink(nextLink);
    setLinkedRepo(nextLink);
    setCloneRepoInput(`${parsed.owner}/${parsed.repo}`);
    setCloneRef(nextLink.branch);
  };

  const handlePush = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!files || !hasProjectFiles) return;
    if (!activeToken) {
      setError('Enter and connect a GitHub Personal Access Token before pushing.');
      return;
    }
    const parsed = parseRepoOwnerAndName(pushRepoInput);
    if (!parsed) {
      setError('Enter a valid target repository (e.g. owner/repo or github.com URL).');
      return;
    }

    setError(null);
    setPushResult(null);
    setIsPushing(true);
    try {
      storeMemoryToken(activeToken);
      const result = await githubSync.pushProject({
        token: activeToken,
        owner: parsed.owner,
        repo: parsed.repo,
        baseBranch,
        newBranch,
        message: commitMessage,
        files,
        mirror,
        openPr: openPr && newBranch.trim() !== baseBranch.trim(),
        prTitle: prTitle.trim() || undefined,
      });
      setLinkedRepo(getLink());
      setPushResult(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to push changes to GitHub.');
    } finally {
      setIsPushing(false);
    }
  };

  return (
    <div className="space-y-4 text-xs">
      {/* Auth section */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-200">
            <Github className="w-4 h-4" />
            {login ? (
              <span>
                Connected as <span className="font-mono text-blue-500">@{login}</span>
              </span>
            ) : (
              <span>GitHub Personal Access Token</span>
            )}
          </div>
          {login && (
            <button
              type="button"
              onClick={handleDisconnect}
              className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-rose-400 cursor-pointer"
            >
              <LogOut className="w-3 h-3" />
              Disconnect
            </button>
          )}
        </div>

        {!login && (
          <div className="space-y-2">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Fine-grained token (Contents + Pull requests: read and write) — optional for cloning public repos.
            </p>
            <form onSubmit={handleConnect} className="flex items-center gap-2">
              <div className="relative flex-1">
                <KeyRound className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
                <Input
                  type="password"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder="github_pat_... or ghp_..."
                  className="pl-8 h-9 text-xs font-mono"
                  autoComplete="off"
                />
              </div>
              <Button
                type="submit"
                variant="secondary"
                size="sm"
                disabled={!tokenInput.trim() || isConnecting}
                className="h-9"
              >
                {isConnecting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Connect'}
              </Button>
            </form>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          <span>
            Token stays in memory for this session only and is never stored on disk.
          </span>
          {linkedRepo && (
            <span className="font-mono text-slate-600 dark:text-slate-300">
              Linked: {linkedRepo.owner}/{linkedRepo.repo} @ {linkedRepo.branch}
              {linkedRepo.sha ? ` (${linkedRepo.sha.slice(0, 7)})` : ''}
            </span>
          )}
        </div>
      </div>

      {/* Mode tabs */}
      {hasProjectFiles && (
        <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 p-0.5">
          <button
            type="button"
            onClick={() => {
              setTab('push');
              setError(null);
            }}
            className={cn(
              'inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium cursor-pointer transition-colors',
              tab === 'push'
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            )}
          >
            <UploadCloud className="w-3.5 h-3.5" />
            Push & PR
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('clone');
              setError(null);
            }}
            className={cn(
              'inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium cursor-pointer transition-colors',
              tab === 'clone'
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            )}
          >
            <DownloadCloud className="w-3.5 h-3.5" />
            Clone Repo
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-md bg-rose-950/50 border border-rose-800/70 px-3 py-2.5 flex items-center gap-2 text-rose-200">
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {tab === 'clone' ? (
        <form onSubmit={handleClone} className="space-y-3">
          {repos.length > 0 && (
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Your recent repositories
              </label>
              <select
                value={cloneRepoInput}
                onChange={(e) => {
                  const full = e.target.value;
                  setCloneRepoInput(full);
                  const found = repos.find((r) => r.fullName === full);
                  if (found) setCloneRef(found.defaultBranch);
                }}
                className="w-full h-9 rounded-md bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-800 px-2.5 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="">Select a repository...</option>
                {repos.map((r) => (
                  <option key={r.fullName} value={r.fullName}>
                    {r.fullName} {r.private ? '(private)' : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          <datalist id="gh-repos">
            {repos.map((r) => (
              <option key={r.fullName} value={r.fullName} />
            ))}
          </datalist>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="sm:col-span-2 space-y-1">
              <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Repository (owner/repo or URL)
              </label>
              <Input
                list="gh-repos"
                value={cloneRepoInput}
                onChange={(e) => setCloneRepoInput(e.target.value)}
                placeholder="owner/repo or https://github.com/owner/repo"
                className="h-9 text-xs font-mono"
                required
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Branch / Tag / SHA
              </label>
              <Input
                value={cloneRef}
                onChange={(e) => setCloneRef(e.target.value)}
                placeholder="default branch"
                className="h-9 text-xs font-mono"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            {linkedRepo && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={isCloning || isPulling}
                onClick={() => setConfirmingPull(true)}
              >
                {isPulling ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Pulling...
                  </>
                ) : (
                  <>
                    <RefreshCw className="w-3.5 h-3.5" />
                    Pull latest
                  </>
                )}
              </Button>
            )}
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={!cloneRepoInput.trim() || isCloning || isPulling}
            >
              {isCloning ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Cloning...
                </>
              ) : (
                <>
                  <DownloadCloud className="w-3.5 h-3.5" />
                  Clone into Workspace
                </>
              )}
            </Button>
          </div>

          {confirmingPull && linkedRepo && (
            <div className="rounded-md bg-amber-950/40 border border-amber-800/60 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-amber-200">
              <span>
                Pull replaces your current project with the latest from{' '}
                <span className="font-mono">
                  {linkedRepo.owner}/{linkedRepo.repo}@{linkedRepo.branch}
                </span>
                . Continue?
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setConfirmingPull(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={handlePullLatest}
                >
                  Confirm Pull
                </Button>
              </div>
            </div>
          )}

          {cloneSuccess && (
            <div className="rounded-md bg-emerald-950/40 border border-emerald-800/60 px-3 py-2 flex items-center gap-2 text-emerald-200">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{cloneSuccess}</span>
            </div>
          )}
        </form>
      ) : (
        <form onSubmit={handlePush} className="space-y-3">
          {repos.length > 0 && (
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Target repository picker
              </label>
              <select
                value={pushRepoInput}
                onChange={(e) => {
                  const full = e.target.value;
                  setPushRepoInput(full);
                  const found = repos.find((r) => r.fullName === full);
                  if (found) setBaseBranch(found.defaultBranch || 'main');
                }}
                className="w-full h-9 rounded-md bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-800 px-2.5 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="">Select a repository...</option>
                {repos.map((r) => (
                  <option key={r.fullName} value={r.fullName}>
                    {r.fullName} ({r.defaultBranch})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="space-y-1">
            <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Repository (owner/repo)
            </label>
            <div className="flex items-center gap-2">
              <Input
                list="gh-push-repos"
                value={pushRepoInput}
                onChange={(e) => setPushRepoInput(e.target.value)}
                placeholder="owner/repo"
                className="h-9 text-xs font-mono flex-1"
                required
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleLinkManual}
                disabled={!pushRepoInput.trim()}
                className="h-9 shrink-0"
              >
                Link
              </Button>
            </div>
            <datalist id="gh-push-repos">
              {repos.map((r) => (
                <option key={r.fullName} value={r.fullName} />
              ))}
            </datalist>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Base branch
              </label>
              <Input
                value={baseBranch}
                onChange={(e) => setBaseBranch(e.target.value)}
                placeholder="main"
                className="h-9 text-xs font-mono"
                required
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Target branch (created if missing)
              </label>
              <Input
                value={newBranch}
                onChange={(e) => setNewBranch(e.target.value)}
                placeholder="agentic/..."
                className="h-9 text-xs font-mono"
                required
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Commit message
            </label>
            <Input
              value={commitMessage}
              onChange={(e) => setCommitMessage(e.target.value)}
              placeholder="feat: update app"
              className="h-9 text-xs"
              minLength={3}
              maxLength={200}
              required
            />
          </div>

          <div className="space-y-2 pt-1">
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={openPr}
                onChange={(e) => setOpenPr(e.target.checked)}
                disabled={newBranch.trim() === baseBranch.trim()}
                className="rounded border-slate-600"
              />
              <GitPullRequest className="w-3.5 h-3.5 text-blue-400" />
              <span>Open Pull Request into {baseBranch || 'base branch'}</span>
            </label>

            {openPr && newBranch.trim() !== baseBranch.trim() && (
              <Input
                value={prTitle}
                onChange={(e) => setPrTitle(e.target.value)}
                placeholder="Optional PR title (defaults to commit message)"
                className="h-8 text-xs"
              />
            )}

            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={mirror}
                onChange={(e) => setMirror(e.target.checked)}
                className="rounded border-slate-600"
              />
              <span>
                Mirror workspace (delete remote files removed locally; preserves .github/, LICENSE, .gitignore)
              </span>
            </label>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={!activeToken || !pushRepoInput.trim() || isPushing}
            >
              {isPushing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Pushing...
                </>
              ) : (
                <>
                  <UploadCloud className="w-3.5 h-3.5" />
                  Commit & Push
                </>
              )}
            </Button>
          </div>

          {pushResult && (
            <div className="rounded-md bg-emerald-950/40 border border-emerald-800/60 p-3 space-y-2 text-emerald-200">
              <div className="flex items-center gap-2 font-medium">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>
                  Committed {pushResult.filesWritten} file(s)
                  {pushResult.filesDeleted > 0 ? `, deleted ${pushResult.filesDeleted}` : ''} on{' '}
                  <span className="font-mono">{pushResult.branch}</span>
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px]">
                {isSafeGitHubUrl(pushResult.commitUrl) && (
                  <a
                    href={pushResult.commitUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-emerald-300 hover:text-white underline"
                  >
                    Commit {pushResult.commitSha.slice(0, 7)}
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                {isSafeGitHubUrl(pushResult.branchUrl) && (
                  <a
                    href={pushResult.branchUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-emerald-300 hover:text-white underline"
                  >
                    <GitBranch className="w-3 h-3" />
                    Branch
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                {isSafeGitHubUrl(pushResult.prUrl) && (
                  <a
                    href={pushResult.prUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-blue-300 hover:text-white underline font-medium"
                  >
                    <GitPullRequest className="w-3 h-3" />
                    View Pull Request
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>
          )}
        </form>
      )}
    </div>
  );
}
