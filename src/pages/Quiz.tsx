import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { explorerTxUrl, type PublicQuestion } from '../lib/questarContract';

export interface ActiveQuizSession {
  mode: 'staked' | 'practice';
  roundId?: string;
  practiceSessionId?: string;
  category: string;
  stakeStroops?: string;
  stakeTxHash?: string | null;
  commitmentHash?: string;
  commitTxHash?: string | null;
  submissionDeadline?: number | null;
  questions: PublicQuestion[];
}

interface QuizProps {
  session: ActiveQuizSession;
  submitting: boolean;
  submitError: string | null;
  onSubmit: (answers: Array<number | null>) => Promise<void>;
  onExit: () => void;
}

const LETTERS = ['A', 'B', 'C', 'D'] as const;

export function Quiz({ session, submitting, submitError, onSubmit, onExit }: QuizProps) {
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Array<number | null>>(() =>
    Array.from({ length: session.questions.length }, () => null),
  );
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const [startedAt] = useState(nowSec);

  useEffect(() => {
    const timer = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', warn);
    return () => {
      clearInterval(timer);
      window.removeEventListener('beforeunload', warn);
    };
  }, []);

  const question = session.questions[currentIdx];
  const answeredCount = answers.filter((a) => a !== null).length;
  const remainingSec =
    session.submissionDeadline !== null && session.submissionDeadline !== undefined
      ? Math.max(0, session.submissionDeadline - nowSec)
      : null;
  const deadlineExpired = remainingSec !== null && remainingSec === 0;

  function formatCountdown(sec: number): string {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  const selectOption = useCallback((optIdx: number) => {
    if (submitting || deadlineExpired) return;
    setAnswers((prev) => {
      const next = [...prev];
      next[currentIdx] = optIdx;
      return next;
    });
  }, [currentIdx, submitting, deadlineExpired]);

  useEffect(() => {
    function answer(event: KeyboardEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat || !/^[1-4]$/.test(event.key)) return;
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable], [role="dialog"]')) return;
      const index = Number(event.key) - 1;
      if (question && index < question.options.length) selectOption(index);
    }
    window.addEventListener('keydown', answer);
    return () => window.removeEventListener('keydown', answer);
  }, [question, selectOption]);

  if (!question) {
    return (
      <div className="card stack">
        <p>No questions loaded for this quiz.</p>
        <button type="button" className="btn btn-secondary" onClick={onExit}>
          Back to Home
        </button>
      </div>
    );
  }

  return (
    <div className="stack" style={{ maxWidth: 780, margin: '0 auto' }}>
      <div className="row-between">
        <div className="row">
          <span className={`badge ${session.mode === 'staked' ? 'badge-accent' : 'badge-success'}`}>
            {session.mode === 'staked' ? `Round #${session.roundId} · XLM Staked` : 'Practice Mode'}
          </span>
          <span className="badge">{session.category}</span>
        </div>

        <div className="row">
          {remainingSec !== null && (
            <span
              className={`badge ${
                remainingSec <= 30 ? 'badge-danger' : remainingSec <= 90 ? 'badge-warning' : ''
              }`}
            >
              <Clock size={13} />
              <span>{deadlineExpired ? 'Deadline Passed' : `Time left: ${formatCountdown(remainingSec)}`}</span>
            </span>
          )}
          {remainingSec === null && <span className="badge"><Clock size={13} /> Elapsed {formatCountdown(nowSec - startedAt)}</span>}
          <span className="muted" style={{ fontSize: '0.86rem' }}>
            Answered {answeredCount}/{session.questions.length}
          </span>
        </div>
      </div>

      {session.mode === 'staked' && session.commitmentHash && (
        <div className="card-subtle row-between" style={{ fontSize: '0.82rem' }}>
          <div className="row">
            <ShieldCheck size={16} strokeWidth={1.9} color="#15803d" aria-hidden="true" />
            <span>
              Committed on-chain:{' '}
              <code className="mono">{session.commitmentHash.slice(0, 16)}...</code>
            </span>
          </div>
          {session.commitTxHash && (
            <a href={explorerTxUrl(session.commitTxHash)} target="_blank" rel="noreferrer">
              commit_round tx <ExternalLink size={12} />
            </a>
          )}
        </div>
      )}

      <div className="progress-track" role="progressbar" aria-label="Question position" aria-valuemin={1} aria-valuemax={session.questions.length} aria-valuenow={currentIdx + 1}>
        <div
          className="progress-fill"
          style={{ width: `${((currentIdx + 1) / session.questions.length) * 100}%` }}
        />
      </div>

      {deadlineExpired && (
        <div className="alert alert-danger alert-error">
          <AlertCircle size={18} style={{ flexShrink: 0 }} />
          <span>
            The submission deadline for this round has passed. Unsubmitted served rounds are
            resolved as 0/10 by the backend sweeper.
          </span>
        </div>
      )}

      <div className="card stack" style={{ gap: '1.1rem' }}>
        <div className="row-between">
          <span className="stat-label">
            Question {currentIdx + 1} of {session.questions.length}
          </span>
          <span className="muted mono" style={{ fontSize: '0.78rem' }}>
            {question.id}
          </span>
        </div>

        <h2 style={{ margin: 0, fontSize: '1.22rem', lineHeight: 1.4 }}>{question.prompt}</h2>

        <small>Choose an answer or press 1–4.</small>
        <div className="stack" style={{ gap: '0.6rem' }}>
          {question.options.map((opt, idx) => {
            const isSelected = answers[currentIdx] === idx;
            return (
              <button
                key={idx}
                type="button"
                disabled={submitting || deadlineExpired}
                aria-pressed={isSelected}
                className={`option-btn ${isSelected ? 'selected' : ''}`}
                onClick={() => selectOption(idx)}
              >
                <span className="option-letter">{LETTERS[idx]}</span>
                <span>{opt}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Question jump pills */}
      <div className="row" style={{ justifyContent: 'center' }}>
        {session.questions.map((q, idx) => {
          const isCurrent = idx === currentIdx;
          const isAnswered = answers[idx] !== null;
          return (
            <button
              key={q.id}
              type="button"
              disabled={submitting}
              onClick={() => setCurrentIdx(idx)}
              className={`btn btn-sm ${
                isCurrent ? 'btn-primary' : isAnswered ? 'btn-success' : 'btn-secondary'
              }`}
              style={{ minWidth: 44, padding: '0.35rem 0.5rem' }}
            >
              {idx + 1}
            </button>
          );
        })}
      </div>

      {submitError && (
        <div className="alert alert-error">
          <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>{submitError}</span>
        </div>
      )}

      <div className="row-between">
        <button
          type="button"
          className="btn btn-secondary"
          disabled={currentIdx === 0 || submitting}
          onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
        >
          <ArrowLeft size={16} />
          <span>Previous</span>
        </button>

        <div className="row">
          {currentIdx < session.questions.length - 1 ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled={submitting}
              onClick={() => setCurrentIdx((i) => Math.min(session.questions.length - 1, i + 1))}
            >
              <span>Next</span>
              <ArrowRight size={16} />
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              disabled={submitting || deadlineExpired}
              onClick={() => void onSubmit(answers)}
            >
              {submitting ? <Loader2 size={16} className="spin" /> : <CheckCircle2 size={16} />}
              <span>
                {submitting
                  ? session.mode === 'staked'
                    ? 'Scoring & Settling On-Chain...'
                    : 'Scoring...'
                  : 'Submit Answers'}
              </span>
            </button>
          )}
        </div>
      </div>

      {answeredCount === session.questions.length && currentIdx < session.questions.length - 1 && (
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button
            type="button"
            className="btn btn-success"
            disabled={submitting || deadlineExpired}
            onClick={() => void onSubmit(answers)}
          >
            {submitting ? <Loader2 size={16} className="spin" /> : <CheckCircle2 size={16} />}
            <span>{submitting ? 'Submitting...' : 'All 10 Answered — Submit Now'}</span>
          </button>
        </div>
      )}
    </div>
  );
}
