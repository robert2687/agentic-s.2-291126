import { expect, test } from 'bun:test';
import { configuredAccounts, requireStudioAccount, studioAccount } from '../server/access';
import { combineProjectUsage, formatProjectUsage } from '../src/lib/projectUsage';

test('account credentials scope a request and block a stale browser tab', () => {
  const password = 'test-password-for-studio';
  const accounts = configuredAccounts(JSON.stringify({ alice: password, bob: password }));
  const authenticate = requireStudioAccount(accounts);
  const authorization = `Basic ${Buffer.from(`alice:${password}`).toString('base64')}`;
  function run(headers) {
    const response = {
      locals: {},
      setHeader() {},
      status(code) { this.code = code; return this; },
      json() {},
    };
    authenticate({ method: 'PUT', get: (name) => headers[name] }, response, () => {
      response.account = studioAccount.getStore();
    });
    return response;
  }

  expect(run({}).code).toBe(401);
  expect(run({ Authorization: authorization, 'X-Studio-Account': accounts[1].id }).code).toBe(403);
  expect(run({ Authorization: authorization, 'Sec-Fetch-Site': 'cross-site' }).code).toBe(403);
  expect(run({ Authorization: authorization, 'X-Studio-Account': accounts[0].id }).account).toBe(accounts[0].id);
  expect(studioAccount.getStore()).toBeUndefined();
});

test('project usage ignores legacy estimates and displays partial provider totals', () => {
  const legacy = { inputTokens: 50, outputTokens: 50, totalTokens: 100, estimatedCostUsd: 1 };
  const reported = { source: 'provider', inputTokens: 3, outputTokens: 4, totalTokens: 9 };
  expect(formatProjectUsage(legacy)).toBe('Usage unavailable');
  const usage = combineProjectUsage(legacy, reported);
  expect(usage.totalTokens).toBe(9);
  expect(formatProjectUsage(usage)).toBe('9 tok reported · Cost unavailable');
  expect(combineProjectUsage(usage, reported).totalTokens).toBe(18);
});
