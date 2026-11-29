import { Router, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { cloneRepo, getMe, GitHubError, pushProject } from './github.js';

export const githubRouter = Router();
githubRouter.use(
  rateLimit({
    windowMs: 60_000,
    limit: 15,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many GitHub requests. Please wait a minute before retrying.' },
  })
);

const TOKEN_RE = /^(ghp_|github_pat_|gho_|ghu_|ghs_)[A-Za-z0-9_]+$/;
const NAME_RE = /^(?!\.\.?$)[A-Za-z0-9._-]{1,100}$/;
const BRANCH_RE = /^(?!.*\.\.)[A-Za-z0-9._/-]{1,100}$/;

/** Token comes from a header, is never stored or logged. */
function tokenOf(req: Request, required: boolean): string | undefined {
  const headerToken = req.header('x-github-token');
  const bearer = req.header('authorization')?.replace(/^Bearer\s+/i, '');
  const t = (headerToken ?? bearer ?? '').trim();
  if (!t) {
    if (required) throw new GitHubError('Missing GitHub token.', 401);
    return undefined;
  }
  if (!TOKEN_RE.test(t)) {
    throw new GitHubError('Token format looks invalid.', 401);
  }
  return t;
}

function fail(res: Response, e: unknown) {
  const status = (e as { status?: number })?.status;
  const code = status && status >= 400 && status < 600 ? status : 500;
  const rawMessage = e instanceof Error ? e.message : 'GitHub request failed';
  const message = e instanceof GitHubError || code < 500 ? rawMessage : 'GitHub request failed';
  res.status(code).json({ error: message });
}

githubRouter.get('/me', async (req: Request, res: Response) => {
  try {
    res.json(await getMe(tokenOf(req, true)!));
  } catch (e) {
    fail(res, e);
  }
});

const CloneSchema = z.object({
  repo: z.string().trim().min(3).max(200),
  ref: z.string().trim().regex(BRANCH_RE).optional(),
});

githubRouter.post('/clone', async (req: Request, res: Response) => {
  try {
    const body = CloneSchema.parse(req.body);
    res.json(await cloneRepo(tokenOf(req, false), body.repo, body.ref));
  } catch (e) {
    fail(res, e instanceof z.ZodError ? new GitHubError('Invalid request.') : e);
  }
});

const FileEntrySchema = z.object({
  path: z.string().min(1).max(300),
  encoding: z.enum(['utf8', 'base64']),
  content: z.string().max(3_000_000),
});

const PushSchema = z.object({
  owner: z.string().trim().regex(NAME_RE),
  repo: z.string().trim().regex(NAME_RE),
  baseBranch: z.string().trim().regex(BRANCH_RE),
  newBranch: z.string().trim().regex(BRANCH_RE),
  message: z.string().trim().min(3).max(200),
  files: z.array(FileEntrySchema).min(1).max(400),
  mirror: z.boolean().default(false),
  openPr: z.boolean().default(false),
  prTitle: z.string().max(200).optional(),
  prBody: z.string().max(4000).optional(),
});

githubRouter.post('/push', async (req: Request, res: Response) => {
  try {
    const body = PushSchema.parse(req.body);
    res.json(await pushProject(tokenOf(req, true)!, body));
  } catch (e) {
    fail(res, e instanceof z.ZodError ? new GitHubError('Invalid push request.') : e);
  }
});

export function createGitHubRouter() {
  return githubRouter;
}
