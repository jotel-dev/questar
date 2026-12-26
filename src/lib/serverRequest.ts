const listeners = new Set<() => void>();
let slowRequests = 0;
export const isServerWaking = () => slowRequests > 0;
export function subscribeToServer(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function changeSlowRequests(delta: number) {
  slowRequests += delta;
  listeners.forEach((listener) => listener());
}

export type RetryPolicy = 'single-attempt' | 'read-only';

export async function requestApiText(url: string, init: RequestInit, policy: RetryPolicy = 'single-attempt') {
  const retryable = policy === 'read-only' && (init.method ?? 'GET').toUpperCase() === 'GET';
  const maxRetries = retryable ? 3 : 0;
  let slow = false;
  const notice = setTimeout(() => {
    slow = true;
    changeSlowRequests(1);
  }, 3000);
  try {
    for (let attempt = 0; ; attempt++) {
      init.signal?.throwIfAborted();
      const controller = new AbortController();
      const signal = init.signal ? AbortSignal.any([init.signal, controller.signal]) : controller.signal;
      const timeout = setTimeout(() => controller.abort(), 60000);
      try {
        const res = await fetch(url, { ...init, signal, redirect: retryable ? init.redirect : 'error' });
        const text = await res.text();
        if (attempt === maxRetries || ![408, 502, 503, 504].includes(res.status)) return { res, text };
      } catch {
        init.signal?.throwIfAborted();
        if (!retryable) throw new Error('No complete response was received. The server may have processed this request.');
        if (attempt === maxRetries) throw new Error('The Questar server is unavailable. Please try again in a moment.');
      } finally {
        clearTimeout(timeout);
      }
      await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt));
    }
  } finally {
    clearTimeout(notice);
    if (slow) changeSlowRequests(-1);
  }
}
