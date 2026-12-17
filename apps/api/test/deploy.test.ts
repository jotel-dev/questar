import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp, type QuestarAppContext } from '../src/app.js';
import { parseCorsOrigins } from '../src/config.js';
import {
  PostgresDatabase,
  buildPostgresPoolConfig,
  createDatabase,
  initSchema,
  isTransientPgError,
  type PostgresPoolLike,
} from '../src/db.js';
import { loadQuestionBank } from '../src/questions.js';
import { InMemoryChainClient, TestClock } from './helpers.js';

const TEST_HMAC_SECRET = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';

describe('Deployment readiness (Neon Postgres, CORS, /health, rate limit)', () => {
  const openContexts: QuestarAppContext[] = [];

  afterEach(async () => {
    while (openContexts.length > 0) {
      const ctx = openContexts.pop()!;
      await ctx.close();
      await ctx.db.close().catch(() => {});
    }
  });

  it('builds Neon-ready pg.PoolConfig with SSL and free-tier pool sizing', () => {
    const neonUrl =
      'postgresql://user:pass@ep-demo-1234.us-east-2.aws.neon.tech/neondb?sslmode=require';
    const cfg = buildPostgresPoolConfig(neonUrl, {});
    expect(cfg.ssl).toEqual({ rejectUnauthorized: true });
    expect(cfg.max).toBe(5);
    expect(cfg.min).toBe(0);
    expect(cfg.idleTimeoutMillis).toBe(20_000);
    expect(cfg.connectionTimeoutMillis).toBe(15_000);
    expect(cfg.allowExitOnIdle).toBe(true);
    expect(cfg.keepAlive).toBe(true);

    // Managed .neon.tech host enables TLS even if sslmode query param is omitted.
    const neonNoParam = buildPostgresPoolConfig(
      'postgresql://user:pass@ep-demo-1234.eu-central-1.aws.neon.tech/neondb',
      {},
    );
    expect(neonNoParam.ssl).toEqual({ rejectUnauthorized: true });

    // Explicit opt-out via sslmode=disable for local Postgres.
    const localCfg = buildPostgresPoolConfig(
      'postgresql://postgres:postgres@localhost:5432/questar?sslmode=disable',
      {},
    );
    expect(localCfg.ssl).toBe(false);

    // Optional PGSSL_REJECT_UNAUTHORIZED=false override for self-signed endpoints.
    const selfSigned = buildPostgresPoolConfig(neonUrl, {
      PGSSL_REJECT_UNAUTHORIZED: 'false',
    });
    expect(selfSigned.ssl).toEqual({ rejectUnauthorized: false });
  });

  it('handles Neon compute suspend pool errors and retries transient connection failures on query and initSchema', async () => {
    expect(isTransientPgError({ code: '57P01' })).toBe(true);
    expect(isTransientPgError({ code: '57P03' })).toBe(true);
    expect(isTransientPgError({ code: 'ECONNRESET' })).toBe(true);
    expect(isTransientPgError(new Error('Connection terminated unexpectedly'))).toBe(true);
    expect(isTransientPgError({ code: '23505', message: 'duplicate key value' })).toBe(false);

    const emitter = new EventEmitter();
    let queryCalls = 0;
    let remainingTransientFailures = 2;

    const fakePool: PostgresPoolLike = {
      async query<T extends Record<string, unknown> = Record<string, unknown>>() {
        queryCalls += 1;
        if (remainingTransientFailures > 0) {
          remainingTransientFailures -= 1;
          const err = Object.assign(new Error('terminating connection due to administrator command'), {
            code: '57P01',
          });
          throw err;
        }
        return { rows: [{ ok: 1 } as unknown as T], rowCount: 1 };
      },
      async end() {},
      on(event, listener) {
        emitter.on(event, listener);
        return emitter;
      },
    };

    const capturedPoolErrors: string[] = [];
    const pgDb = new PostgresDatabase(fakePool, {
      retryDelaysMs: [1, 1],
      onPoolError: (err) => capturedPoolErrors.push(err.message),
    });

    // Emitting an idle pool error (Neon scale-to-zero) must NOT crash the process.
    emitter.emit('error', new Error('Connection terminated unexpectedly'));
    expect(capturedPoolErrors).toEqual(['Connection terminated unexpectedly']);

    // Query succeeds after 2 transient Neon-suspend failures.
    const res = await pgDb.query<{ ok: number }>('SELECT 1 AS ok');
    expect(res.rows[0]?.ok).toBe(1);
    expect(queryCalls).toBe(3);

    // initSchema also survives a single cold-start wake error (57P03).
    remainingTransientFailures = 1;
    await expect(initSchema(pgDb)).resolves.toBeUndefined();

    // Non-transient SQL error must NOT be retried.
    const nonTransientPool: PostgresPoolLike = {
      async query() {
        queryCalls += 1;
        throw Object.assign(new Error('duplicate key value violates unique constraint'), {
          code: '23505',
        });
      },
      async end() {},
      on(event, listener) {
        emitter.on(event, listener);
        return emitter;
      },
    };
    const beforeCalls = queryCalls;
    const nonTransientDb = new PostgresDatabase(nonTransientPool, { retryDelaysMs: [1, 1] });
    await expect(nonTransientDb.query('INSERT INTO t VALUES (1)')).rejects.toThrow(/duplicate key/i);
    expect(queryCalls - beforeCalls).toBe(1);
  });

  it('supports comma-separated CORS_ORIGIN, keeps /health secret-free, and enforces rate limiting while exempting /health', async () => {
    expect(parseCorsOrigins('https://questar.vercel.app/, http://localhost:5173 ')).toEqual([
      'https://questar.vercel.app',
      'http://localhost:5173',
    ]);

    const clock = new TestClock();
    const chain = new InMemoryChainClient(clock);
    const db = await createDatabase({ databaseUrl: null, pgliteDataDir: ':memory:' });
    const ctx = await buildApp({
      config: {
        databaseUrl: null,
        pgliteDataDir: ':memory:',
        sessionHmacSecret: TEST_HMAC_SECRET,
        corsOrigin: 'https://questar.vercel.app/, http://localhost:5173',
        rateLimitMax: 3,
      },
      db,
      chainClient: chain,
      questionBank: loadQuestionBank({ defaultPrivatePath: null }),
      clock: clock.now,
      startSweeper: false,
    });
    openContexts.push(ctx);

    // Allowed origin #1
    const cors1 = await ctx.app.inject({
      method: 'GET',
      url: '/health',
      headers: { origin: 'https://questar.vercel.app' },
    });
    expect(cors1.statusCode).toBe(200);
    expect(cors1.headers['access-control-allow-origin']).toBe('https://questar.vercel.app');

    // Allowed origin #2
    const cors2 = await ctx.app.inject({
      method: 'GET',
      url: '/health',
      headers: { origin: 'http://localhost:5173' },
    });
    expect(cors2.statusCode).toBe(200);
    expect(cors2.headers['access-control-allow-origin']).toBe('http://localhost:5173');

    // Disallowed origin gets no Access-Control-Allow-Origin header
    const corsDenied = await ctx.app.inject({
      method: 'GET',
      url: '/health',
      headers: { origin: 'https://untrusted.example.com' },
    });
    expect(corsDenied.headers['access-control-allow-origin']).toBeUndefined();

    // /health reports db type and questionBankSource with zero secrets
    const healthText = cors1.body;
    expect(cors1.json()).toMatchObject({
      ok: true,
      db: 'pglite',
      questionBankSource: 'sample',
    });
    expect(healthText).not.toContain(TEST_HMAC_SECRET);
    expect(healthText).not.toContain('verifierSecretKey');
    expect(healthText).not.toContain('databaseUrl');

    // Rate limiting triggers 429 on normal API routes after rateLimitMax (3)
    for (let i = 0; i < 3; i += 1) {
      const okReq = await ctx.app.inject({ method: 'GET', url: '/api/daily-challenge' });
      expect(okReq.statusCode).toBe(200);
    }
    const throttled = await ctx.app.inject({ method: 'GET', url: '/api/daily-challenge' });
    expect(throttled.statusCode).toBe(429);

    // /health remains exempt from rate limiting
    const healthStillOk = await ctx.app.inject({ method: 'GET', url: '/health' });
    expect(healthStillOk.statusCode).toBe(200);
  });
});
