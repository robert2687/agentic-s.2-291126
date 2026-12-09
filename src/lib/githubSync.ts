import { studioFetch, studioStorageKey } from './studioAccount';
import type { ProjectFiles } from '../services/webcontainer';

export interface FileEntry {
  path: string;
  encoding: 'utf8' | 'base64';
  content: string;
}

export type GitHubFileEntry = FileEntry;

export interface RepoLink {
  owner: string;
  repo: string;
  branch: string;
  sha: string; // commit we last cloned or pushed
}

export interface GitHubRepoSummary {
  fullName: string;
  defaultBranch: string;
  private: boolean;
}

export interface GitHubMeResult {
  login: string;
  repos: GitHubRepoSummary[];
}

export interface GitHubCloneResult {
  owner: string;
  repo: string;
  branch: string;
  sha: string;
  files: ProjectFiles;
}

export interface GitHubPushResult {
  branch: string;
  commitSha: string;
  commitUrl: string;
  branchUrl: string;
  prUrl?: string;
  filesWritten: number;
  filesDeleted: number;
}

export interface PushOptions {
  link: RepoLink;
  newBranch: string;
  message: string;
  mirror: boolean;
  openPr: boolean;
  prTitle?: string;
  prBody?: string;
}

const LINK_KEY = studioStorageKey('gh-link');
const SKIP = /(^|\/)(node_modules|\.git|dist|\.DS_Store)(\/|$)/;

/**
 * Token stays strictly in JS memory for the active page lifecycle
 * (never persisted in localStorage or sessionStorage).
 */
let memoryToken = '';

export const getToken = (): string => memoryToken;
export const setToken = (t: string): void => {
  memoryToken = t.trim();
};
export const clearToken = (): void => {
  memoryToken = '';
};

export const getLink = (): RepoLink | null => {
  try {
    const raw = localStorage.getItem(LINK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RepoLink>;
    if (
      typeof parsed?.owner === 'string' &&
      typeof parsed?.repo === 'string' &&
      typeof parsed?.branch === 'string' &&
      typeof parsed?.sha === 'string'
    ) {
      return {
        owner: parsed.owner,
        repo: parsed.repo,
        branch: parsed.branch,
        sha: parsed.sha,
      };
    }
    return null;
  } catch {
    return null;
  }
};

export const setLink = (link: RepoLink): void => {
  try {
    localStorage.setItem(LINK_KEY, JSON.stringify(link));
  } catch {
    // Ignore storage quota errors
  }
};

export const clearLink = (): void => {
  try {
    localStorage.removeItem(LINK_KEY);
  } catch {
    // Ignore storage errors
  }
};

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

const base64ToBytes = (b64: string): Uint8Array =>
  Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

export const toEntries = (files: ProjectFiles): FileEntry[] => {
  const entries: FileEntry[] = [];
  for (const [path, content] of Object.entries(files)) {
    if (!path || SKIP.test(path)) continue;
    entries.push(
      typeof content === 'string'
        ? { path, encoding: 'utf8', content }
        : { path, encoding: 'base64', content: bytesToBase64(content) }
    );
  }
  return entries;
};

export const fromEntries = (entries: FileEntry[]): ProjectFiles =>
  Object.fromEntries(
    entries.map((e) => [e.path, e.encoding === 'utf8' ? e.content : base64ToBytes(e.content)])
  );

export const projectFilesToEntries = toEntries;
export const entriesToProjectFiles = fromEntries;

async function api<T>(
  path: string,
  init: RequestInit & { tokenOverride?: string } = {}
): Promise<T> {
  const { tokenOverride, headers: extraHeaders, ...rest } = init;
  const token = (tokenOverride ?? getToken()).trim();
  const res = await studioFetch(`/api/github${path}`, {
    ...rest,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { 'x-github-token': token } : {}),
      ...(extraHeaders as Record<string, string> | undefined),
    },
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    throw new Error(data.error ?? `GitHub error ${res.status}`);
  }
  return data as T;
}

export const fetchMe = (tokenOverride?: string) =>
  api<GitHubMeResult>('/me', { tokenOverride });

export async function cloneRepo(
  repo: string,
  ref?: string,
  tokenOverride?: string
): Promise<ProjectFiles> {
  const r = await api<{
    owner: string;
    repo: string;
    branch: string;
    sha: string;
    files: FileEntry[];
  }>('/clone', {
    method: 'POST',
    tokenOverride,
    body: JSON.stringify({ repo: repo.trim(), ref: ref?.trim() || undefined }),
  });
  setLink({ owner: r.owner, repo: r.repo, branch: r.branch, sha: r.sha });
  return fromEntries(r.files);
}

export async function pushProject(
  files: ProjectFiles,
  o: PushOptions,
  tokenOverride?: string
): Promise<GitHubPushResult> {
  const result = await api<GitHubPushResult>('/push', {
    method: 'POST',
    tokenOverride,
    body: JSON.stringify({
      owner: o.link.owner.trim(),
      repo: o.link.repo.trim(),
      baseBranch: o.link.branch.trim(),
      newBranch: o.newBranch.trim(),
      message: o.message.trim(),
      files: toEntries(files),
      mirror: o.mirror,
      openPr: o.openPr,
      prTitle: o.prTitle?.trim() || undefined,
      prBody: o.prBody?.trim() || undefined,
    }),
  });
  setLink({ ...o.link, sha: result.commitSha });
  return result;
}

export const githubSync = {
  getMe: (token: string) => fetchMe(token),

  async cloneRepo(params: {
    repo: string;
    ref?: string;
    token?: string;
  }): Promise<GitHubCloneResult> {
    const r = await api<{
      owner: string;
      repo: string;
      branch: string;
      sha: string;
      files: FileEntry[];
    }>('/clone', {
      method: 'POST',
      tokenOverride: params.token,
      body: JSON.stringify({
        repo: params.repo.trim(),
        ref: params.ref?.trim() || undefined,
      }),
    });
    setLink({ owner: r.owner, repo: r.repo, branch: r.branch, sha: r.sha });
    return {
      owner: r.owner,
      repo: r.repo,
      branch: r.branch,
      sha: r.sha,
      files: fromEntries(r.files),
    };
  },

  pushProject(params: {
    token: string;
    owner: string;
    repo: string;
    baseBranch: string;
    newBranch: string;
    message: string;
    files: ProjectFiles;
    mirror: boolean;
    openPr: boolean;
    prTitle?: string;
    prBody?: string;
  }): Promise<GitHubPushResult> {
    return pushProject(
      params.files,
      {
        link: {
          owner: params.owner,
          repo: params.repo,
          branch: params.baseBranch,
          sha: getLink()?.sha ?? '',
        },
        newBranch: params.newBranch,
        message: params.message,
        mirror: params.mirror,
        openPr: params.openPr,
        prTitle: params.prTitle,
        prBody: params.prBody,
      },
      params.token
    );
  },
};
