import { afterEach, expect, it, vi } from 'vitest';
import { needsTestXlm } from './testnetBalance';

afterEach(() => vi.unstubAllGlobals());
it.each([[404, '', true], [200, '0.0000000', true], [200, '0.0000001', false]] as const)(
  'recognizes account status %i and native balance %s', async (status, balance, expected) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ balances: [
      { asset_type: 'native', balance },
    ] }, { status })));
    expect(await needsTestXlm('address', new AbortController().signal)).toBe(expected);
  },
);
it('keeps an unavailable balance distinct from zero', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 503 })));
  await expect(needsTestXlm('address', new AbortController().signal)).rejects.toThrow();
});
