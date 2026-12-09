import type { TokenUsage } from '../../shared/types';

export function combineProjectUsage(previous?: TokenUsage, current?: TokenUsage): TokenUsage {
  const measured = previous?.source === 'provider' ? previous : undefined;
  return {
    source: 'provider',
    estimatedCostUsd: current?.estimatedCostUsd !== undefined &&
      (!previous?.totalTokens || measured?.estimatedCostUsd !== undefined)
      ? (measured?.estimatedCostUsd ?? 0) + current.estimatedCostUsd
      : undefined,
    inputTokens: (measured?.inputTokens ?? 0) + (current?.inputTokens ?? 0),
    outputTokens: (measured?.outputTokens ?? 0) + (current?.outputTokens ?? 0),
    totalTokens: (measured?.totalTokens ?? 0) + (current?.totalTokens ?? 0),
    partial: Boolean(!current || current.partial || measured?.partial ||
      (!measured && previous && previous.totalTokens > 0)),
  };
}

export function formatProjectUsage(usage?: TokenUsage) {
  if (usage?.source !== 'provider' || (usage.partial && usage.totalTokens === 0)) {
    return 'Usage unavailable';
  }
  const tokens = `${usage.totalTokens.toLocaleString()} tok${usage.partial ? ' reported' : ''}`;
  return usage.estimatedCostUsd === undefined
    ? `${tokens} · Cost unavailable`
    : `${tokens} · Est. $${usage.estimatedCostUsd.toFixed(4)}`;
}
