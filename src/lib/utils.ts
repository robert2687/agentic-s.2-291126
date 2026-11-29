import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatRelativeTime(isoDate: string): string {
  const diffMs = Date.now() - new Date(isoDate).getTime();
  const mins = Math.max(0, Math.floor(diffMs / 60000));
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(isoDate).toLocaleDateString();
}

export interface BrowserCompatInfo {
  browserName: string;
  browserVersion: string;
  crossOriginIsolated: boolean;
  hasSharedArrayBuffer: boolean;
  isEmbeddedIframe: boolean;
  criticalIssues: string[];
  warnings: string[];
  compatible: boolean;
}

export function detectBrowserCompatibility(): BrowserCompatInfo {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  let browserName = 'Unknown Browser';
  let browserVersion = '';

  if (ua.includes('Edg/')) {
    browserName = 'Microsoft Edge';
    browserVersion = ua.match(/Edg\/([\d.]+)/)?.[1] ?? '';
  } else if (ua.includes('Chrome/') && !ua.includes('Edg/')) {
    browserName = 'Google Chrome';
    browserVersion = ua.match(/Chrome\/([\d.]+)/)?.[1] ?? '';
  } else if (ua.includes('Firefox/')) {
    browserName = 'Mozilla Firefox';
    browserVersion = ua.match(/Firefox\/([\d.]+)/)?.[1] ?? '';
  } else if (ua.includes('Safari/') && !ua.includes('Chrome/')) {
    browserName = 'Apple Safari';
    browserVersion = ua.match(/Version\/([\d.]+)/)?.[1] ?? '';
  }

  const crossOriginIsolated = typeof window !== 'undefined' && Boolean(window.crossOriginIsolated);
  const hasSharedArrayBuffer = typeof SharedArrayBuffer !== 'undefined';
  const isEmbeddedIframe =
    typeof window !== 'undefined' &&
    (() => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    })();

  const criticalIssues: string[] = [];
  const warnings: string[] = [];

  if (!crossOriginIsolated) {
    criticalIssues.push(
      'window.crossOriginIsolated is false. COOP (same-origin) and COEP (require-corp) headers are required to unlock WebContainers.'
    );
  }
  if (!hasSharedArrayBuffer) {
    criticalIssues.push(
      'SharedArrayBuffer is unavailable in this execution context. In-browser Node.js containers cannot boot.'
    );
  }

  if (isEmbeddedIframe && !crossOriginIsolated) {
    warnings.push(
      'Running inside an embedded iframe without parent cross-origin-isolated delegation. Sandboxed Preview Runtime remains available.'
    );
  }
  if (browserName === 'Apple Safari') {
    warnings.push(
      'Safari has stricter ServiceWorker and COEP iframe isolation policies than Chromium-based browsers.'
    );
  }

  return {
    browserName,
    browserVersion,
    crossOriginIsolated,
    hasSharedArrayBuffer,
    isEmbeddedIframe,
    criticalIssues,
    warnings,
    compatible: crossOriginIsolated && hasSharedArrayBuffer,
  };
}
