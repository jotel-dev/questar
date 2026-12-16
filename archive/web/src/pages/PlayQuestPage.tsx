import { useEffect, useState } from 'react';
import { TxLink } from '../components/TxLink';
import type { QuestarClient } from '../lib/client';
import { formatQuestarError } from '../lib/errors';
import { formatTimeRemaining, formatTokenAmount } from '../lib/stellar';
import type { Quest, Submission, TriviaQuestion } from '../types/questar';

interface PlayQuestPageProps {
  client: QuestarClient;
  quests: Quest[];
  selectedQuestId: bigint | null;
  activeWallet: string;
  signMessage?: (message: string) => Promise<string>;
  now: bigint;
  onSelectQuest: (questId: bigint) => void;
  onSubmitted: () => void;
  onGoToClaim: (questId: bigint) => void;
}

const CHOICE_LETTERS = ['A', 'B', 'C', 'D'] as const;

export function PlayQuestPage({
  client,
  quests,
  selectedQuestId,
  activeWallet,
  signMessage,
  now,
  onSelectQuest,
  onSubmitted,
  onGoToClaim,
}: PlayQuestPageProps) {
  const activeQuest =
    quests.find((q) => q.id === selectedQuestId) ?? quests[0] ?? null;
  const meta = activeQuest ? client.getQuestMetadata(activeQuest.id) : null;

  const [questions, setQuestions] = useState<TriviaQuestion[]>([]);
  const [loadingQuestions, setLoadingQuestions] = useState(false);
  const [selectedAnswers, setSelectedAnswers] = useState<Record<string, string>>(
    {},
  );
  const [existingSubmission, setExistingSubmission] =
    useState<Submission | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [resultBanner, setResultBanner] = useState<{
    score: number;
    passed: boolean;
    reserved: boolean;
    txHash: string | null;
  } | null>(null);

  useEffect(() => {
    setSelectedAnswers({});
    setErrorMsg(null);
    setResultBanner(null);

    if (!activeQuest) {
      setQuestions([]);
      setExistingSubmission(null);
      return;
    }

    let cancelled = false;
    setLoadingQuestions(true);

    void client
      .getQuestQuestions(activeQuest.id)
      .then((qs) => {
        if (!cancelled) setQuestions(qs);
      })
      .catch((err) => {
        if (!cancelled) setErrorMsg(formatQuestarError(err));
      })
      .finally(() => {
        if (!cancelled) setLoadingQuestions(false);
      });

    if (activeWallet) {
      void client
        .getSubmission(activeQuest.id, activeWallet)
        .then((sub) => {
          if (!cancelled) setExistingSubmission(sub);
        })
        .catch(() => {
          if (!cancelled) setExistingSubmission(null);
        });
    } else {
      setExistingSubmission(null);
    }

    return () => {
      cancelled = true;
    };
  }, [activeQuest, activeWallet, client]);

  if (!activeQuest) {
    return (
      <section className="card">
        <h1>Play Quest</h1>
        <p className="muted">
          {client.isMock
            ? 'No quests available yet. Create one first.'
            : 'No quests loaded yet — deploy the Questar contract on Testnet or switch VITE_USE_MOCK=true.'}
        </p>
      </section>
    );
  }

  const ended = now >= activeQuest.deadline;
  const allAnswered =
    questions.length > 0 &&
    questions.every((q) => Boolean(selectedAnswers[q.id]));

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!activeQuest) return;
    setErrorMsg(null);
    setResultBanner(null);

    if (!activeWallet) {
      setErrorMsg('Please connect a Stellar wallet before submitting answers.');
      return;
    }
    if (!allAnswered) {
      setErrorMsg(
        'Please select an answer for every question before submitting.',
      );
      return;
    }

    setSubmitting(true);
    try {
      const orderedAnswers = questions.map((q) => selectedAnswers[q.id]);
      const result = await client.submitAnswersAndVerify({
        questId: activeQuest.id,
        player: activeWallet,
        answers: orderedAnswers,
        signMessage,
      });

      const sub = await client
        .getSubmission(activeQuest.id, activeWallet)
        .catch(() => null);
      setExistingSubmission(sub);
      setResultBanner(result);
      onSubmitted();
    } catch (err) {
      setErrorMsg(formatQuestarError(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section>
      <div className="page-header">
        <div>
          <h1>Play Quest</h1>
          <p>
            Questions are fetched without the answer key via{' '}
            <code>getQuestQuestions</code>. Submitting signs a single-use nonce
            challenge for the backend verifier.
          </p>
        </div>

        <div className="field" style={{ minWidth: '240px' }}>
          <label htmlFor="play-quest-select">Select Quest</label>
          <select
            id="play-quest-select"
            value={activeQuest.id.toString()}
            onChange={(e) => onSelectQuest(BigInt(e.target.value))}
          >
            {quests.map((q) => {
              const qMeta = client.getQuestMetadata(q.id);
              return (
                <option key={q.id.toString()} value={q.id.toString()}>
                  #{q.id.toString()} — {qMeta?.title ?? `Quest ${q.id.toString()}`}
                </option>
              );
            })}
          </select>
        </div>
      </div>

      <div className="card" style={{ marginBottom: '1rem' }}>
        <div className="card-title-row">
          <div>
            <h2>{meta?.title ?? `Quest #${activeQuest.id.toString()}`}</h2>
            {meta?.description && (
              <p className="muted" style={{ margin: '0.25rem 0 0' }}>
                {meta.description}
              </p>
            )}
          </div>
          <span className={`badge ${ended ? 'badge-neutral' : 'badge-active'}`}>
            {formatTimeRemaining(activeQuest.deadline, now)}
          </span>
        </div>

        <div className="stats-row">
          <div className="stat-box">
            <div className="stat-label">Reward</div>
            <div className="stat-value">
              {formatTokenAmount(
                activeQuest.rewardPerPass,
                meta?.tokenDecimals ?? 7,
                meta?.tokenSymbol ?? 'XLM',
              )}
            </div>
          </div>
          <div className="stat-box">
            <div className="stat-label">Pass Threshold</div>
            <div className="stat-value">&ge; {activeQuest.passThreshold}%</div>
          </div>
          <div className="stat-box">
            <div className="stat-label">Reserved Slots</div>
            <div className="stat-value">
              {activeQuest.winnersReserved} / {activeQuest.maxWinners}
            </div>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="alert alert-error" style={{ marginBottom: '1rem' }}>
          {errorMsg}
        </div>
      )}

      {resultBanner && (
        <div
          className={`alert ${
            resultBanner.reserved
              ? 'alert-success'
              : resultBanner.passed
                ? 'alert-warning'
                : 'alert-error'
          }`}
          style={{ marginBottom: '1rem' }}
        >
          <strong>Score recorded: {resultBanner.score}%.</strong>{' '}
          {resultBanner.reserved
            ? 'You passed and reserved a winner slot! Head to Claim to withdraw your payout.'
            : resultBanner.passed
              ? 'You passed, but all winner slots were already reserved (FCFS). Your score is recorded on-chain without a reward slot.'
              : `Below the ${activeQuest.passThreshold}% pass threshold.`}
          <TxLink txHash={resultBanner.txHash} label="Verifier submit_result Tx" />
          <div style={{ marginTop: '0.6rem' }}>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => onGoToClaim(activeQuest.id)}
            >
              View Claim Status
            </button>
          </div>
        </div>
      )}

      {existingSubmission && !resultBanner && (
        <div className="alert alert-info" style={{ marginBottom: '1rem' }}>
          This wallet already submitted a score of{' '}
          <strong>{existingSubmission.score}%</strong> (
          {existingSubmission.claimed
            ? 'Reward claimed'
            : existingSubmission.reserved
              ? 'Reward reserved — ready to claim'
              : existingSubmission.score >= activeQuest.passThreshold
                ? 'Passed, but quest slots were full'
                : 'Below pass threshold'}
          ).{' '}
          <button
            type="button"
            className="btn btn-sm"
            style={{ marginLeft: '0.5rem' }}
            onClick={() => onGoToClaim(activeQuest.id)}
          >
            Go to Claim
          </button>
        </div>
      )}

      <form className="card" onSubmit={handleSubmit}>
        {loadingQuestions ? (
          <p className="muted">Loading quest questions…</p>
        ) : (
          questions.map((question, qIdx) => (
            <div
              key={question.id}
              style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}
            >
              <div style={{ fontWeight: 600 }}>
                {qIdx + 1}. {question.prompt}
              </div>
              <div className="option-list">
                {question.options.map((opt, optIdx) => {
                  const letter = CHOICE_LETTERS[optIdx];
                  const isSelected = selectedAnswers[question.id] === letter;
                  return (
                    <button
                      key={letter}
                      type="button"
                      className={`option-btn ${isSelected ? 'selected' : ''}`}
                      onClick={() =>
                        setSelectedAnswers((prev) => ({
                          ...prev,
                          [question.id]: letter,
                        }))
                      }
                    >
                      {opt}
                    </button>
                  );
                })}
              </div>
            </div>
          ))
        )}

        <div className="actions-row">
          <button
            type="submit"
            className="btn btn-primary"
            disabled={submitting || loadingQuestions || questions.length === 0}
          >
            {submitting ? 'Signing & Submitting…' : 'Submit Answers'}
          </button>
          {ended && (
            <span
              className="muted"
              style={{ fontSize: '0.84rem', alignSelf: 'center' }}
            >
              Deadline passed — submitting will demonstrate the contract&apos;s
              DeadlinePassed guard.
            </span>
          )}
        </div>
      </form>
    </section>
  );
}
