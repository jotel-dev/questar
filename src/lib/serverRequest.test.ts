import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isServerWaking, requestApiText } from './serverRequest';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('keeps the notice until the last slow response finishes', async () => {
  const finish: Array<(value: string) => void> = [];
  vi.stubGlobal('fetch', vi.fn(async () => ({
    status: 200, text: () => new Promise<string>((resolve) => finish.push(resolve)),
  })));
  const a = requestApiText('/a', {});
  const b = requestApiText('/b', {});
  await vi.advanceTimersByTimeAsync(2999);
  expect(isServerWaking()).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(isServerWaking()).toBe(true);
  finish[0]!('a');
  await a;
  expect(isServerWaking()).toBe(true);
  finish[1]!('b');
  await b;
  expect(isServerWaking()).toBe(false);
});
it('limits transient failure retries to three', async () => {
  const fetcher = vi.fn(async () => new Response('', { status: 503 }));
  vi.stubGlobal('fetch', fetcher);
  const result = requestApiText('/test', {});
  await vi.runAllTimersAsync();
  expect((await result).res.status).toBe(503);
  expect(fetcher).toHaveBeenCalledTimes(4);
});
it('recovers from a network error and preserves application errors', async () => {
  const fetcher = vi.fn().mockRejectedValueOnce(new TypeError()).mockResolvedValue(new Response('', { status: 409 }));
  vi.stubGlobal('fetch', fetcher);
  const result = requestApiText('/test', {});
  await vi.runAllTimersAsync();
  expect((await result).res.status).toBe(409);
  expect(fetcher).toHaveBeenCalledTimes(2);
});
