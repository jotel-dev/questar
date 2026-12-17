import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = dirname(fileURLToPath(import.meta.url));
const apiRoot = resolve(__dirname, '..');
const repoRoot = resolve(apiRoot, '..', '..');

// Load repo-root .env first, then optional apps/api/.env overrides (never overwriting explicit process.env).
for (const envPath of [resolve(repoRoot, '.env'), resolve(apiRoot, '.env')]) {
  if (existsSync(envPath)) {
    dotenv.config({ path: envPath, override: false });
  }
}

export const CONTRACT_TIMEOUT_SECONDS = 7_200;
export const QUESTIONS_PER_ROUND = 10;
export const SESSION_TTL_SECONDS = 900; // 15 minutes
export const CHALLENGE_TTL_SECONDS = 300; // 5 minutes

export const DEFAULT_QUESTAR_CONTRACT_ID =
  'CAPO6ZZKK3AKTUBQ7K7CCA64CWYCDWAJHUDSPRXWJ5LTGMQEQ5ADZXUF';
export const DEFAULT_XLM_SAC_ID =
  'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
export const DEFAULT_READONLY_ACCOUNT =
  'GDTYOAJRCPQE6SHHXP4XIDDLOVHGNA3IJTGS7FJVOI44MPIYIYWGQOEX';

export interface ApiConfig {
  nodeEnv: string;
  port: number;
  host: string;
  corsOrigin: string;
  databaseUrl: string | null;
  pgliteDataDir: string;
  sessionHmacSecret: string;
  verifierSecretKey: string | null;
  stellarRpcUrl: string;
  stellarNetworkPassphrase: string;
  contractId: string;
  xlmSacId: string;
  questionsPath: string | null;
  questionsJsonBase64: string | null;
  submissionWindowSeconds: number;
  settlementBufferSeconds: number;
  sweeperIntervalMs: number;
  rateLimitMax: number;
}

function parsePositiveInt(raw: string | undefined, fallback: number, name: string): number {
  if (!raw || raw.trim() === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer, got: ${raw}`);
  }
  return parsed;
}

export function parseCorsOrigins(raw: string): true | string[] {
  const trimmed = raw.trim();
  if (trimmed === '*') return true;
  const list = trimmed
    .split(',')
    .map((entry) => entry.trim().replace(/\/+$/, ''))
    .filter((entry) => entry.length > 0);
  return list.length > 0 ? list : ['http://localhost:5173'];
}

export function loadConfig(overrides: Partial<ApiConfig> = {}): ApiConfig {
  const env = process.env;
  const nodeEnv = overrides.nodeEnv ?? env.NODE_ENV ?? 'development';

  const rawSessionSecret = overrides.sessionHmacSecret ?? env.SESSION_HMAC_SECRET?.trim() ?? '';
  let sessionHmacSecret = rawSessionSecret;
  if (!sessionHmacSecret) {
    if (nodeEnv === 'production') {
      throw new Error('SESSION_HMAC_SECRET is required in production');
    }
    // Ephemeral secret for local dev/test so the server starts cleanly on a fresh clone.
    sessionHmacSecret = randomBytes(32).toString('hex');
  }

  const config: ApiConfig = {
    nodeEnv,
    port: overrides.port ?? parsePositiveInt(env.PORT ?? env.API_PORT, 3001, 'PORT'),
    host: overrides.host ?? env.API_HOST ?? '0.0.0.0',
    corsOrigin: overrides.corsOrigin ?? env.CORS_ORIGIN ?? 'http://localhost:5173',
    databaseUrl:
      overrides.databaseUrl !== undefined
        ? overrides.databaseUrl
        : env.DATABASE_URL?.trim() || null,
    pgliteDataDir:
      overrides.pgliteDataDir ?? (env.PGLITE_DATA_DIR?.trim() || resolve(apiRoot, '.pglite')),
    sessionHmacSecret,
    verifierSecretKey:
      overrides.verifierSecretKey !== undefined
        ? overrides.verifierSecretKey
        : env.VERIFIER_SECRET_KEY?.trim() || null,
    stellarRpcUrl:
      overrides.stellarRpcUrl ?? env.STELLAR_RPC_URL?.trim() ?? 'https://soroban-testnet.stellar.org',
    stellarNetworkPassphrase:
      overrides.stellarNetworkPassphrase ??
      env.STELLAR_NETWORK_PASSPHRASE?.trim() ??
      'Test SDF Network ; September 2015',
    contractId:
      overrides.contractId ?? (env.QUESTAR_CONTRACT_ID?.trim() || DEFAULT_QUESTAR_CONTRACT_ID),
    xlmSacId: overrides.xlmSacId ?? (env.XLM_SAC_ID?.trim() || DEFAULT_XLM_SAC_ID),
    questionsPath:
      overrides.questionsPath !== undefined
        ? overrides.questionsPath
        : env.QUESTIONS_PATH?.trim() || null,
    questionsJsonBase64:
      overrides.questionsJsonBase64 !== undefined
        ? overrides.questionsJsonBase64
        : env.QUESTIONS_JSON_BASE64?.trim() || null,
    submissionWindowSeconds:
      overrides.submissionWindowSeconds ??
      parsePositiveInt(env.SUBMISSION_WINDOW_SECONDS, 300, 'SUBMISSION_WINDOW_SECONDS'),
    settlementBufferSeconds:
      overrides.settlementBufferSeconds ??
      parsePositiveInt(env.SETTLEMENT_BUFFER_SECONDS, 600, 'SETTLEMENT_BUFFER_SECONDS'),
    sweeperIntervalMs:
      overrides.sweeperIntervalMs ??
      parsePositiveInt(env.SWEEPER_INTERVAL_MS, 15_000, 'SWEEPER_INTERVAL_MS'),
    rateLimitMax:
      overrides.rateLimitMax ?? parsePositiveInt(env.RATE_LIMIT_MAX, 120, 'RATE_LIMIT_MAX'),
  };

  if (config.submissionWindowSeconds < 10) {
    throw new Error('SUBMISSION_WINDOW_SECONDS must be at least 10 seconds');
  }
  if (config.submissionWindowSeconds + config.settlementBufferSeconds >= CONTRACT_TIMEOUT_SECONDS) {
    throw new Error(
      `SUBMISSION_WINDOW_SECONDS (${config.submissionWindowSeconds}) + SETTLEMENT_BUFFER_SECONDS (${config.settlementBufferSeconds}) must be strictly less than ${CONTRACT_TIMEOUT_SECONDS}s`,
    );
  }

  return config;
}
