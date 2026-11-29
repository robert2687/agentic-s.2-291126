import { Octokit } from '@octokit/rest';
import { unzipSync } from 'fflate';

export interface FileEntry {
  path: string;
  encoding: 'utf8' | 'base64';
  content: string;
}

const TEXT_EXT = /\.(jsx?|tsx?|mjs|cjs|css|json|html|md|svg|txt|ya?ml|csv)$/i;
const SKIP = /(^|\/)(node_modules|\.git|dist|\.DS_Store)(\/|$)/;
const MAX_FILES = 400;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 15 * 1024 * 1024;
const MAX_REPO_KB = 50_000; // refuse repos larger than ~50 MB
const PRESERVE_ON_MIRROR = /^(\.github\/|LICENSE|\.gitignore|\.gitattributes)/;

/** Patterns of secrets that must never be committed. */
const SECRET_RE =
  /(nvapi-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{30,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;

export class GitHubError extends Error {
  constructor(
    message: string,
    public status = 400
  ) {
    super(message);
  }
}

const client = (token?: string) =>
  new Octokit({ auth: token || undefined, userAgent: 'agentic-studio' });

/** Accepts "owner/repo", "https://github.com/owner/repo(.git)" and ".../tree/<branch>". */
export function parseRepo(input: string): { owner: string; repo: string; branch?: string } {
  const m = input
    .trim()
    .match(
      /^(?:https?:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/tree\/([\w./-]+))?\/?$/
    );
  if (!m) {
    throw new GitHubError('Invalid repository. Use owner/repo or a github.com URL.');
  }
  return { owner: m[1], repo: m[2], branch: m[3] };
}

function safePath(path: string): boolean {
  return (
    Boolean(path) &&
    !path.startsWith('/') &&
    !path.includes('\\') &&
    !path.split('/').includes('..') &&
    !SKIP.test(path)
  );
}

function assertValidRef(ref: string, label = 'branch'): void {
  const clean = ref.trim();
  if (
    !clean ||
    clean.length > 200 ||
    clean.startsWith('/') ||
    clean.endsWith('/') ||
    clean.startsWith('.') ||
    clean.endsWith('.lock') ||
    clean.includes('..') ||
    clean.includes('@{') ||
    /[\s~^:?*[\]\\]/.test(clean)
  ) {
    throw new GitHubError(`Invalid ${label} name.`);
  }
}

export interface GitHubRepoSummary {
  fullName: string;
  defaultBranch: string;
  private: boolean;
}

/** Who am I + a list of recently pushed repos (for the picker). */
export async function getMe(token: string): Promise<{
  login: string;
  repos: GitHubRepoSummary[];
}> {
  const octo = client(token);
  const me = await octo.rest.users.getAuthenticated();
  const repos = await octo.rest.repos.listForAuthenticatedUser({
    sort: 'pushed',
    per_page: 50,
  });
  return {
    login: me.data.login,
    repos: repos.data.map((r) => ({
      fullName: r.full_name,
      defaultBranch: r.default_branch,
      private: r.private,
    })),
  };
}

/** Downloads a repository as files. Token is optional for public repos. */
export async function cloneRepo(
  token: string | undefined,
  input: string,
  refInput?: string
): Promise<{
  owner: string;
  repo: string;
  branch: string;
  sha: string;
  files: FileEntry[];
}> {
  const octo = client(token);
  const parsed = parseRepo(input);
  const { owner, repo } = parsed;

  const meta = await octo.rest.repos.get({ owner, repo });
  if (meta.data.size > MAX_REPO_KB) {
    throw new GitHubError('Repository is too large (over 50 MB).', 413);
  }

  const ref = (refInput || parsed.branch || meta.data.default_branch).trim();
  assertValidRef(ref, 'branch/ref');

  const commit = await octo.rest.repos.getCommit({ owner, repo, ref });

  // Zipball: one request instead of one request per file.
  const res = await octo.request('GET /repos/{owner}/{repo}/zipball/{ref}', {
    owner,
    repo,
    ref: commit.data.sha,
  });
  const zip = Buffer.isBuffer(res.data)
    ? new Uint8Array(res.data)
    : res.data instanceof Uint8Array
      ? res.data
      : new Uint8Array(res.data as ArrayBuffer);

  const raw = unzipSync(zip, {
    filter: (f) => !f.name.endsWith('/') && f.originalSize <= MAX_FILE_BYTES,
  });
  const files: FileEntry[] = [];
  let total = 0;

  for (const [name, bytes] of Object.entries(raw)) {
    const filePath = name.split('/').slice(1).join('/'); // drop "owner-repo-sha/" root folder
    if (!safePath(filePath)) continue;
    total += bytes.byteLength;
    if (total > MAX_TOTAL_BYTES) {
      throw new GitHubError('Repository content exceeds 15 MB.', 413);
    }
    if (files.length >= MAX_FILES) {
      throw new GitHubError(`More than ${MAX_FILES} files.`, 413);
    }
    files.push(
      TEXT_EXT.test(filePath)
        ? { path: filePath, encoding: 'utf8', content: Buffer.from(bytes).toString('utf8') }
        : { path: filePath, encoding: 'base64', content: Buffer.from(bytes).toString('base64') }
    );
  }

  if (!files.some((f) => f.path === 'package.json')) {
    throw new GitHubError(
      'No package.json in the repository root. Only Vite/Node projects can run in the preview.'
    );
  }

  return { owner, repo, branch: ref, sha: commit.data.sha, files };
}

export interface PushParams {
  owner: string;
  repo: string;
  baseBranch: string;
  newBranch: string;
  message: string;
  files: FileEntry[];
  mirror: boolean; // also delete repo files that are not in the project
  openPr: boolean;
  prTitle?: string;
  prBody?: string;
}

const statusOf = (e: unknown) => (e as { status?: number }).status;

/** Commits the project to a branch (creating it if needed) and optionally opens a PR. */
export async function pushProject(token: string, p: PushParams) {
  assertValidRef(p.baseBranch, 'base branch');
  assertValidRef(p.newBranch, 'target branch');

  // Safety checks before anything leaves the server.
  let total = 0;
  for (const f of p.files) {
    if (!safePath(f.path)) throw new GitHubError(`Unsafe path: ${f.path}`);
    if (/(^|\/)\.env(\.|$)/.test(f.path)) {
      throw new GitHubError(`Refusing to commit ${f.path}`);
    }
    if (f.encoding === 'utf8' && SECRET_RE.test(f.content)) {
      throw new GitHubError(`Possible secret found in ${f.path}. Remove it and try again.`);
    }
    total += f.content.length;
  }
  if (total > 25 * 1024 * 1024) {
    throw new GitHubError('Project is too large to push.', 413);
  }

  const octo = client(token);
  const { owner, repo } = p;

  // If the target branch already exists we continue on top of it, otherwise we branch from the base.
  let targetExists = true;
  try {
    await octo.rest.git.getRef({ owner, repo, ref: `heads/${p.newBranch}` });
  } catch (e) {
    if (statusOf(e) !== 404) throw e;
    targetExists = false;
  }

  const parentBranch = targetExists ? p.newBranch : p.baseBranch;
  const parentRef = await octo.rest.git.getRef({ owner, repo, ref: `heads/${parentBranch}` });
  const parentSha = parentRef.data.object.sha;
  const parentCommit = await octo.rest.git.getCommit({
    owner,
    repo,
    commit_sha: parentSha,
  });

  // Text goes inline in the tree, binary files become blobs first.
  const entries: {
    path: string;
    mode: '100644';
    type: 'blob';
    sha?: string | null;
    content?: string;
  }[] = [];
  for (const f of p.files) {
    if (f.encoding === 'utf8') {
      entries.push({ path: f.path, mode: '100644', type: 'blob', content: f.content });
    } else {
      const blob = await octo.rest.git.createBlob({
        owner,
        repo,
        content: f.content,
        encoding: 'base64',
      });
      entries.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.data.sha });
    }
  }

  if (p.mirror) {
    const keep = new Set(p.files.map((f) => f.path));
    const existing = await octo.rest.git.getTree({
      owner,
      repo,
      tree_sha: parentCommit.data.tree.sha,
      recursive: 'true',
    });
    for (const item of existing.data.tree) {
      if (
        item.type === 'blob' &&
        item.path &&
        !keep.has(item.path) &&
        !PRESERVE_ON_MIRROR.test(item.path)
      ) {
        entries.push({ path: item.path, mode: '100644', type: 'blob', sha: null }); // null sha deletes the file
      }
    }
  }

  const tree = await octo.rest.git.createTree({
    owner,
    repo,
    base_tree: parentCommit.data.tree.sha,
    tree: entries,
  });
  const commit = await octo.rest.git.createCommit({
    owner,
    repo,
    message: p.message,
    tree: tree.data.sha,
    parents: [parentSha],
  });

  if (targetExists) {
    await octo.rest.git.updateRef({
      owner,
      repo,
      ref: `heads/${p.newBranch}`,
      sha: commit.data.sha,
    });
  } else {
    await octo.rest.git.createRef({
      owner,
      repo,
      ref: `refs/heads/${p.newBranch}`,
      sha: commit.data.sha,
    });
  }

  let prUrl: string | undefined;
  if (p.openPr && p.newBranch !== p.baseBranch) {
    try {
      const pr = await octo.rest.pulls.create({
        owner,
        repo,
        head: p.newBranch,
        base: p.baseBranch,
        title: p.prTitle || p.message,
        body: p.prBody || 'Generated with Agentic Studio.',
      });
      prUrl = pr.data.html_url;
    } catch (e) {
      if (statusOf(e) !== 422) throw e; // 422 = a PR for this branch already exists
    }
  }

  return {
    branch: p.newBranch,
    commitSha: commit.data.sha,
    commitUrl: `https://github.com/${owner}/${repo}/commit/${commit.data.sha}`,
    branchUrl: `https://github.com/${owner}/${repo}/tree/${p.newBranch}`,
    prUrl,
    filesWritten: entries.filter((e) => e.sha !== null).length,
    filesDeleted: entries.filter((e) => e.sha === null).length,
  };
}
