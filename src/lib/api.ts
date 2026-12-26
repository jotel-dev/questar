import { requestApiText, type RetryPolicy } from './serverRequest';
import type { PublicQuestion, RevealData } from './questarContract';

export const CATEGORIES = [
  'Mathematics',
  'Geography',
  'History',
  'General Knowledge',
] as const;

export type Category = (typeof CATEGORIES)[number];
export type RoundCategory = Category | 'daily';

export interface ApiHealth {
  ok: boolean;
  service: string;
  asset: string;
  db: string;
  contractId: string;
  xlmSacId: string;
  questionBankSource: 'private' | 'sample';
  questionCount: number;
  pendingSettlements: number;
}

export interface RoundQuestionsResponse {
  roundId: string;
  category: string;
  status: string;
  commitmentHash: string;
  commitTxHash: string | null;
  submissionDeadline: number | null;
  questions: PublicQuestion[];
  reused: boolean;
}

export interface VerifyRoundResponse {
  roundId: string;
  score: number;
  total: number;
  won: boolean;
  payoutStroops: string;
  settlementStatus: 'confirmed' | 'pending' | 'expired';
  resolveTxHash: string | null;
  commitmentHash: string;
  settlementError: string | null;
  reveal: RevealData | null;
}

export interface RoundStatusResponse {
  roundId: string;
  category: string;
  status: string;
  stakeStroops: string;
  score: number | null;
  payoutStroops: string | null;
  timedOutUnsubmitted: boolean;
  commitmentHash: string;
  commitTxHash: string | null;
  resolveTxHash: string | null;
  submissionDeadline: number | null;
  resolveConfirmedAt: number | null;
  reveal: RevealData | null;
}

export interface RoundRevealResponse extends RevealData {
  commitTxHash: string | null;
  resolveTxHash: string | null;
  score: number | null;
  payoutStroops: string | null;
}

export interface PracticeQuestionsResponse {
  sessionId: string;
  category: Category;
  questions: PublicQuestion[];
}

export interface VerifyPracticeResponse {
  sessionId: string;
  score: number;
  total: number;
  correctAnswers: number[];
}

export interface DailyLeaderboardEntry {
  rank: number;
  player: string;
  roundId: string;
  score: number;
  payoutStroops: string;
  submittedAt: number;
}

export interface AllTimeLeaderboardEntry {
  rank: number;
  player: string;
  roundsPlayed: number;
  bestScore: number;
  totalWonStroops: string;
}

export interface ProfileRoundSummary {
  roundId: string;
  category: string;
  status: string;
  stakeStroops: string;
  score: number | null;
  payoutStroops: string | null;
  commitmentHash: string;
  commitTxHash: string | null;
  resolveTxHash: string | null;
  createdAt: number;
  reveal: RevealData | null;
}

export interface PlayerProfileResponse {
  address: string;
  asset: string;
  stats: {
    totalRounds: number;
    resolvedRounds: number;
    wins: number;
    totalStakedStroops: string;
    totalWonStroops: string;
    owedStroops: string | null;
  };
  rounds: ProfileRoundSummary[];
}

interface StoredSession {
  address: string;
  token: string;
  expiresAt: number;
}

const SESSION_STORAGE_KEY = 'questar_session_v1';

export function getApiBaseUrl(): string {
  const env: Partial<ImportMetaEnv> =
    typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {};
  const raw = env.VITE_API_URL?.trim() || 'http://127.0.0.1:3001';
  return raw.replace(/\/+$/, '');
}

async function apiRequest<T>(path: string, init: RequestInit = {}, policy: RetryPolicy = 'single-attempt'): Promise<T> {
  const url = `${getApiBaseUrl()}${path}`;
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const { res, text } = await requestApiText(url, { ...init, headers }, policy);
  let json: Record<string, unknown> = {};
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = { error: text };
    }
  }

  if (!res.ok) {
    const message =
      typeof json.error === 'string'
        ? json.error
        : `Request failed with HTTP ${res.status}`;
    const detail = typeof json.detail === 'string' ? ` (${json.detail})` : '';
    throw new Error(`${message}${detail}`);
  }

  return json as T;
}

export function loadCachedSession(address: string, nowSec = Math.floor(Date.now() / 1000)): StoredSession | null {
  if (typeof sessionStorage === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSession>;
    if (
      parsed.address === address &&
      typeof parsed.token === 'string' &&
      typeof parsed.expiresAt === 'number' &&
      parsed.expiresAt > nowSec + 30
    ) {
      return parsed as StoredSession;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveCachedSession(session: StoredSession): void {
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage quota errors in private browsing.
  }
}

export function clearCachedSession(): void {
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export async function ensureApiSession(
  address: string,
  signMessage: (message: string) => Promise<string>,
): Promise<string> {
  const cached = loadCachedSession(address);
  if (cached) return cached.token;

  const challenge = await apiRequest<{
    address: string;
    nonce: string;
    message: string;
    issuedAt: number;
    expiresAt: number;
  }>(`/api/challenge?address=${encodeURIComponent(address)}`);

  const signature = await signMessage(challenge.message);

  const session = await apiRequest<{
    address: string;
    token: string;
    expiresAt: number;
  }>('/api/session', {
    method: 'POST',
    body: JSON.stringify({
      address,
      nonce: challenge.nonce,
      signature,
    }),
  });

  saveCachedSession(session);
  return session.token;
}

export function fetchHealth(): Promise<ApiHealth> {
  return apiRequest<ApiHealth>('/health', {}, 'read-only');
}

export function requestRoundQuestions(
  token: string,
  roundId: string,
  category: RoundCategory,
): Promise<RoundQuestionsResponse> {
  return apiRequest<RoundQuestionsResponse>('/api/round-questions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ roundId, category }),
  });
}

export function submitRoundAnswers(
  token: string,
  roundId: string,
  answers: Array<number | null>,
): Promise<VerifyRoundResponse> {
  return apiRequest<VerifyRoundResponse>('/api/verify-round', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ roundId, answers }),
  });
}

export function fetchRoundStatus(
  token: string,
  roundId: string,
): Promise<RoundStatusResponse> {
  return apiRequest<RoundStatusResponse>(`/api/round-status/${encodeURIComponent(roundId)}`, {
    headers: { Authorization: `Bearer ${token}` },
  }, 'read-only');
}

export function fetchRoundReveal(roundId: string): Promise<RoundRevealResponse> {
  return apiRequest<RoundRevealResponse>(`/api/rounds/${encodeURIComponent(roundId)}/reveal`, {}, 'read-only');
}

export function fetchPracticeQuestions(category: Category): Promise<PracticeQuestionsResponse> {
  return apiRequest<PracticeQuestionsResponse>(
    `/api/practice-questions?category=${encodeURIComponent(category)}`,
  );
}

export function submitPracticeAnswers(
  sessionId: string,
  answers: Array<number | null>,
): Promise<VerifyPracticeResponse> {
  return apiRequest<VerifyPracticeResponse>('/api/verify-practice', {
    method: 'POST',
    body: JSON.stringify({ sessionId, answers }),
  });
}

export function fetchDailyChallenge(): Promise<{
  dateUtc: string;
  questionCount: number;
  entries: DailyLeaderboardEntry[];
}> {
  return apiRequest('/api/daily-challenge', {}, 'read-only');
}

export function fetchLeaderboard(
  mode: 'daily' | 'all',
): Promise<
  | { mode: 'daily'; dateUtc: string; entries: DailyLeaderboardEntry[] }
  | { mode: 'all'; entries: AllTimeLeaderboardEntry[] }
> {
  return apiRequest(`/api/leaderboard?mode=${mode}`, {}, 'read-only');
}

export function fetchProfile(address: string): Promise<PlayerProfileResponse> {
  return apiRequest<PlayerProfileResponse>(`/api/profile/${encodeURIComponent(address)}`, {}, 'read-only');
}
