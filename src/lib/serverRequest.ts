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

export async function requestApiText(url: string, init: RequestInit) {
  let slow = false;
  const notice = setTimeout(() => {
    slow = true;
    changeSlowRequests(1);
  }, 3000);
  try {
    for (let attempt = 0; ; attempt++) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 60000);
      try {
        const res = await fetch(url, { ...init, signal: controller.signal });
        const text = await res.text();
        if (attempt === 3 || ![408, 502, 503, 504].includes(res.status)) return { res, text };
      } catch {
        if (attempt === 3) throw new Error('The Questar server is unavailable. Please try again in a moment.');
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
