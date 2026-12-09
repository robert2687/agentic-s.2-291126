import { studioAccount } from '../access.js';
import type { CompletionUsage } from './provider.js';

interface ProviderMetric {
  providerId: string;
  modelId: string;
  requests: number;
  successes: number;
  failures: number;
  rateLimitErrors: number;
  fallbackEvents: number;
  inputTokens: number;
  outputTokens: number;
  actualCostUsd: number;
  estimatedCostUsd: number;
  costAvailable: boolean;
  averageResponseMs: number;
  lastUsedAt?: string;
  lastError?: string;
}

interface ProviderErrorLog {
  providerId: string;
  modelId: string;
  timestamp: string;
  status?: number;
  message: string;
}

const metricsByAccount = new Map<string, Map<string, ProviderMetric>>();
const errorsByAccount = new Map<string, ProviderErrorLog[]>();

function accountKey() {
  return studioAccount.getStore() ?? 'local';
}

function metricKey(providerId: string, modelId: string) {
  return `${providerId}\u0000${modelId}`;
}

function currentMetrics() {
  const account = accountKey();
  let metrics = metricsByAccount.get(account);
  if (!metrics) {
    metrics = new Map();
    metricsByAccount.set(account, metrics);
  }
  return metrics;
}

function redact(message: string) {
  return message
    .replace(/(?:sk|nvapi|gsk|cohere)-[\w-]{12,}/gi, '[redacted]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/https?:\/\/[^/\s:@]+:[^/@\s]+@/gi, '[redacted]@')
    .slice(0, 400);
}

function getOrCreate(providerId: string, modelId: string) {
  const metrics = currentMetrics();
  const key = metricKey(providerId, modelId);
  let metric = metrics.get(key);
  if (!metric) {
    metric = {
      providerId,
      modelId,
      requests: 0,
      successes: 0,
      failures: 0,
      rateLimitErrors: 0,
      fallbackEvents: 0,
      inputTokens: 0,
      outputTokens: 0,
      actualCostUsd: 0,
      estimatedCostUsd: 0,
      costAvailable: false,
      averageResponseMs: 0,
    };
    metrics.set(key, metric);
  }
  return metric;
}

export function recordProviderSuccess(
  providerId: string,
  modelId: string,
  durationMs: number,
  usage?: CompletionUsage,
  fallback = false
) {
  const metric = getOrCreate(providerId, modelId);
  metric.requests++;
  metric.successes++;
  metric.fallbackEvents += Number(fallback);
  metric.averageResponseMs += (durationMs - metric.averageResponseMs) / metric.successes;
  metric.inputTokens += usage?.inputTokens ?? 0;
  metric.outputTokens += usage?.outputTokens ?? 0;
  metric.actualCostUsd += usage?.reportedCostUsd ?? 0;
  metric.estimatedCostUsd += usage?.estimatedCostUsd ?? 0;
  metric.costAvailable ||= usage?.reportedCostUsd !== undefined || usage?.estimatedCostUsd !== undefined;
  metric.lastUsedAt = new Date().toISOString();
}

export function recordProviderFailure(
  providerId: string,
  modelId: string,
  durationMs: number,
  error: unknown,
  fallback = false
) {
  const metric = getOrCreate(providerId, modelId);
  const failure = error instanceof Error ? error : new Error(String(error));
  const status = (failure as Error & { status?: number }).status;
  metric.requests++;
  metric.failures++;
  metric.rateLimitErrors += Number(status === 429);
  metric.fallbackEvents += Number(fallback);
  metric.averageResponseMs += (durationMs - metric.averageResponseMs) / (metric.successes + metric.failures);
  metric.lastUsedAt = new Date().toISOString();
  metric.lastError = redact(failure.message);
  const account = accountKey();
  const entries = errorsByAccount.get(account) ?? [];
  entries.push({ providerId, modelId, timestamp: metric.lastUsedAt, status, message: metric.lastError });
  errorsByAccount.set(account, entries.slice(-50));
}

export function getProviderAnalytics() {
  const metrics = [...currentMetrics().values()].map((metric) => ({ ...metric }));
  const errors = [...(errorsByAccount.get(accountKey()) ?? [])].reverse();
  const grouped = new Map<string, ProviderMetric[]>();
  for (const metric of metrics) {
    const items = grouped.get(metric.providerId) ?? [];
    items.push(metric);
    grouped.set(metric.providerId, items);
  }
  return {
    requests: metrics.reduce((sum, item) => sum + item.requests, 0),
    successes: metrics.reduce((sum, item) => sum + item.successes, 0),
    failures: metrics.reduce((sum, item) => sum + item.failures, 0),
    rateLimitErrors: metrics.reduce((sum, item) => sum + item.rateLimitErrors, 0),
    fallbackEvents: metrics.reduce((sum, item) => sum + item.fallbackEvents, 0),
    inputTokens: metrics.reduce((sum, item) => sum + item.inputTokens, 0),
    outputTokens: metrics.reduce((sum, item) => sum + item.outputTokens, 0),
    actualCostUsd: metrics.reduce((sum, item) => sum + item.actualCostUsd, 0),
    estimatedCostUsd: metrics.reduce((sum, item) => sum + item.estimatedCostUsd, 0),
    providers: [...grouped.values()].map((items) => ({
      providerId: items[0].providerId,
      requests: items.reduce((sum, item) => sum + item.requests, 0),
      successes: items.reduce((sum, item) => sum + item.successes, 0),
      failures: items.reduce((sum, item) => sum + item.failures, 0),
      rateLimitErrors: items.reduce((sum, item) => sum + item.rateLimitErrors, 0),
      fallbackEvents: items.reduce((sum, item) => sum + item.fallbackEvents, 0),
      inputTokens: items.reduce((sum, item) => sum + item.inputTokens, 0),
      outputTokens: items.reduce((sum, item) => sum + item.outputTokens, 0),
      actualCostUsd: items.reduce((sum, item) => sum + item.actualCostUsd, 0),
      estimatedCostUsd: items.reduce((sum, item) => sum + item.estimatedCostUsd, 0),
      averageResponseMs: Math.round(items.reduce((sum, item) =>
        sum + item.averageResponseMs * item.requests, 0) /
        Math.max(1, items.reduce((sum, item) => sum + item.requests, 0))),
    })),
    models: metrics,
    errors,
    since: metrics.reduce<string | undefined>((earliest, item) =>
      item.lastUsedAt && (!earliest || item.lastUsedAt < earliest) ? item.lastUsedAt : earliest, undefined),
  };
}
