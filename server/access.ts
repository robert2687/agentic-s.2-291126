import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export const studioAccount = new AsyncLocalStorage<string>();

function digest(value: string) {
  return createHash('sha256').update(value).digest();
}

export function configuredAccounts(value: string | undefined) {
  if (!value) return [];
  const users: unknown = JSON.parse(value);
  if (!users || typeof users !== 'object' || Array.isArray(users)) {
    throw new Error('STUDIO_USERS must be a JSON object mapping usernames to passwords');
  }
  const entries = Object.entries(users);
  if (!entries.length || entries.some(([name, password]) =>
    !/^[A-Za-z0-9._-]+$/.test(name) || typeof password !== 'string' || password.length < 16
  )) {
    throw new Error('STUDIO_USERS requires valid usernames and passwords of at least 16 characters');
  }
  return entries.map(([name, password]) => ({
    id: digest(name).toString('hex'),
    credentials: digest(`${name}:${password}`),
  }));
}

export function requireStudioAccount(accounts: ReturnType<typeof configuredAccounts>) {
  return (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const authorization = req.get('Authorization') ?? '';
    const match = /^Basic ([A-Za-z0-9+/=]+)$/i.exec(authorization);
    const credentials = match && digest(Buffer.from(match[1], 'base64').toString('utf8'));
    const account = credentials && accounts.find((entry) =>
      timingSafeEqual(entry.credentials, credentials)
    );
    if (!account) {
      res.setHeader('WWW-Authenticate', 'Basic realm="Agentic Studio", charset="UTF-8"');
      res.status(401).json({ error: 'Sign in to Agentic Studio' });
      return;
    }

    const pageAccount = req.get('X-Studio-Account');
    if (pageAccount !== undefined && pageAccount !== account.id) {
      res.status(403).json({ error: 'Your Studio account has changed. Reload this page.' });
      return;
    }

    // Browsers automatically attach Basic credentials to same-origin requests.
    const fetchSite = req.get('Sec-Fetch-Site');
    const origin = req.get('Origin');
    if (
      !['GET', 'HEAD', 'OPTIONS'].includes(req.method) &&
      ((fetchSite && fetchSite !== 'same-origin') ||
        (origin && origin !== `${req.protocol}://${req.get('host')}`))
    ) {
      res.status(403).json({ error: 'Use the Studio origin to update this workspace' });
      return;
    }

    res.locals.studioAccount = account.id;
    studioAccount.run(account.id, next);
  };
}
