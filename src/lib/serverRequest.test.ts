import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isServerWaking, requestApiText } from './serverRequest';
import { ensureApiSession, fetchPracticeQuestions, requestRoundQuestions, submitPracticeAnswers, submitRoundAnswers } from './api';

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
  const result = requestApiText('/test', {}, 'read-only');
  await vi.runAllTimersAsync();
  expect((await result).res.status).toBe(503);
  expect(fetcher).toHaveBeenCalledTimes(4);
});
it('recovers from a network error and preserves application errors', async () => {
  const fetcher = vi.fn().mockRejectedValueOnce(new TypeError()).mockResolvedValue(new Response('', { status: 409 }));
  vi.stubGlobal('fetch', fetcher);
  const result = requestApiText('/test', {}, 'read-only');
  await vi.runAllTimersAsync();
  expect((await result).res.status).toBe(409);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it.each([
  ['challenge', () => ensureApiSession('player', async () => 'fixture')],
  ['practice-questions', () => fetchPracticeQuestions('History')],
  ['round-questions', () => requestRoundQuestions('fixture', '1', 'History')],
  ['verify-round', () => submitRoundAnswers('fixture', '1', [0])],
  ['verify-practice', () => submitPracticeAnswers('fixture', [0])],
] as const)('sends the state-changing %s request once on HTTP 503', async (_endpoint, call) => {
  const fetcher = vi.fn(async () => Response.json({ error: 'Unavailable' }, { status: 503 }));
  vi.stubGlobal('fetch', fetcher);
  const rejected = expect(call()).rejects.toThrow('Unavailable');
  await vi.runAllTimersAsync();
  await rejected;
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('does not replay session creation after losing its response body', async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ nonce: 'fixture', message: 'fixture' }))
    .mockResolvedValue({ status: 200, text: async () => { throw new TypeError('Connection lost'); } });
  vi.stubGlobal('fetch', fetcher);
  const rejected = expect(ensureApiSession('player', async () => 'fixture')).rejects.toThrow('may have processed');
  await vi.runAllTimersAsync();
  await rejected;
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[1]?.[0]).toMatch(/\/api\/session$/);
});

it('does not replay a POST after an ambiguous network failure even with read-only opt-in', async () => {
  const fetcher = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
  vi.stubGlobal('fetch', fetcher);
  const rejected = expect(requestApiText('/api/verify-round', { method: 'POST' }, 'read-only'))
    .rejects.toThrow('may have processed');
  await vi.runAllTimersAsync();
  await rejected;
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each([['GET', 4], ['POST', 1]] as const)('limits %s attempts after a timeout', async (method, attempts) => {
  const fetcher = vi.fn((_url: string, { signal }: { signal: AbortSignal }) =>
    new Promise<Response>((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason))));
  vi.stubGlobal('fetch', fetcher);
  const rejected = expect(requestApiText('/test', { method }, 'read-only')).rejects.toThrow();
  await vi.runAllTimersAsync();
  await rejected;
  expect(fetcher).toHaveBeenCalledTimes(attempts);
});
