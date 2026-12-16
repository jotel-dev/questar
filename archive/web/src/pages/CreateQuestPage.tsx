import { useEffect, useState } from 'react';
import { TxLink } from '../components/TxLink';
import {
  DEFAULT_VERIFIER_ADDRESS,
  DEMO_TOKENS,
} from '../data/sampleQuests';
import type { QuestarClient } from '../lib/client';
import {
  bytesToHex,
  computeAnswerCommit,
  encodeAnswerKey,
  generateRandomSalt,
  hexToBytes,
} from '../lib/crypto';
import { formatQuestarError } from '../lib/errors';
import {
  STELLAR_TESTNET_CONFIG,
  formatTokenAmount,
  isValidAccountAddress,
  isValidContractAddress,
  parseTokenAmount,
} from '../lib/stellar';
import type { TriviaQuestion } from '../types/questar';

interface CreateQuestPageProps {
  client: QuestarClient;
  activeWallet: string;
  onCreated: (questId: bigint) => void;
}

interface DraftQuestion {
  prompt: string;
  options: [string, string, string, string];
  correct: 'A' | 'B' | 'C' | 'D';
}

const INITIAL_QUESTIONS: DraftQuestion[] = [
  {
    prompt: 'What is the native asset of the Stellar network?',
    options: ['A: Lumens (XLM)', 'B: Ether (ETH)', 'C: Sol (SOL)', 'D: Satoshis (BTC)'],
    correct: 'A',
  },
  {
    prompt: 'Which language is the primary SDK for Soroban smart contracts?',
    options: ['A: Solidity', 'B: Rust', 'C: Move', 'D: Cairo'],
    correct: 'B',
  },
];

export function CreateQuestPage({
  client,
  activeWallet,
  onCreated,
}: CreateQuestPageProps) {
  const [title, setTitle] = useState('Stellar Ecosystem Sprint');
  const [description, setDescription] = useState(
    'Answer quick Stellar & Soroban questions to earn a fixed XLM reward.',
  );
  const [selectedTokenIdx, setSelectedTokenIdx] = useState('0');
  const [customTokenAddress, setCustomTokenAddress] = useState('');
  const [rewardInput, setRewardInput] = useState('15');
  const [maxWinnersInput, setMaxWinnersInput] = useState('3');
  const [passThresholdInput, setPassThresholdInput] = useState('50');
  const [deadlineMinutesInput, setDeadlineMinutesInput] = useState('60');
  const [verifierAddress, setVerifierAddress] = useState(
    client.isMock ? DEFAULT_VERIFIER_ADDRESS : '',
  );
  const [questions, setQuestions] = useState<DraftQuestion[]>(INITIAL_QUESTIONS);
  const [salt, setSalt] = useState(() => generateRandomSalt(12));
  const [commitHex, setCommitHex] = useState('');
  const [commitBytes, setCommitBytes] = useState<Uint8Array | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [createdTxHash, setCreatedTxHash] = useState<string | null>(null);

  const availableTokens = client.isMock
    ? DEMO_TOKENS
    : [
        {
          symbol: 'XLM',
          label: 'Testnet Native XLM (SAC)',
          decimals: 7,
          address: STELLAR_TESTNET_CONFIG.nativeXlmSacId,
        },
      ];

  const isCustomToken = selectedTokenIdx === 'custom';
  const selectedPreset =
    availableTokens[Number(selectedTokenIdx)] ?? availableTokens[0];
  const tokenAddress = isCustomToken
    ? customTokenAddress.trim()
    : selectedPreset.address;
  const tokenSymbol = isCustomToken ? 'TOKEN' : selectedPreset.symbol;
  const tokenDecimals = isCustomToken ? 7 : selectedPreset.decimals;

  // In live Testnet mode, pre-fill the verifier public key from `/verifier` `/health`.
  useEffect(() => {
    if (client.isMock || verifierAddress) return;
    let cancelled = false;
    const base = STELLAR_TESTNET_CONFIG.verifierUrl.replace(/\/+$/, '');
    void fetch(`${base}/health`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { verifierPublicKey?: string | null } | null) => {
        if (!cancelled && data?.verifierPublicKey) {
          setVerifierAddress(data.verifierPublicKey);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [client.isMock, verifierAddress]);

  const answerKeyArray = questions.map((q) => q.correct);
  const canonicalAnswers = answerKeyArray.join(',');

  // Live browser-side sha256(answers || salt) commitment computation.
  useEffect(() => {
    let cancelled = false;
    async function compute() {
      const bytes = await computeAnswerCommit(
        encodeAnswerKey(answerKeyArray),
        salt,
      );
      if (!cancelled) {
        setCommitBytes(bytes);
        setCommitHex(bytesToHex(bytes));
      }
    }
    void compute();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canonicalAnswers, salt]);

  const parsedReward = parseTokenAmount(rewardInput, tokenDecimals);
  const parsedMaxWinners = Number(maxWinnersInput);
  const totalPool =
    parsedReward !== null &&
    Number.isInteger(parsedMaxWinners) &&
    parsedMaxWinners > 0
      ? parsedReward * BigInt(parsedMaxWinners)
      : null;

  function updateQuestion(idx: number, patch: Partial<DraftQuestion>) {
    setQuestions((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, ...patch } : item)),
    );
  }

  function updateOption(qIdx: number, optIdx: number, value: string) {
    setQuestions((prev) =>
      prev.map((item, i) => {
        if (i !== qIdx) return item;
        const nextOpts: [string, string, string, string] = [...item.options];
        nextOpts[optIdx] = value;
        return { ...item, options: nextOpts };
      }),
    );
  }

  function addQuestion() {
    setQuestions((prev) => [
      ...prev,
      {
        prompt: '',
        options: ['A: ', 'B: ', 'C: ', 'D: '],
        correct: 'A',
      },
    ]);
  }

  function removeQuestion(idx: number) {
    if (questions.length <= 1) return;
    setQuestions((prev) => prev.filter((_, i) => i !== idx));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!title.trim()) {
      setErrorMsg('Please enter a quest title.');
      return;
    }
    if (!isValidContractAddress(tokenAddress)) {
      setErrorMsg(
        'Token address must be a valid Stellar contract ID (starting with C…).',
      );
      return;
    }
    if (!isValidAccountAddress(verifierAddress)) {
      setErrorMsg(
        'Verifier address must be a valid Stellar public key (starting with G…).',
      );
      return;
    }
    if (parsedReward === null || parsedReward <= 0n) {
      setErrorMsg('Reward per winner must be a positive token amount.');
      return;
    }
    if (!Number.isInteger(parsedMaxWinners) || parsedMaxWinners <= 0) {
      setErrorMsg('Max winners must be a whole number >= 1.');
      return;
    }
    const threshold = Number(passThresholdInput);
    if (!Number.isInteger(threshold) || threshold < 1 || threshold > 100) {
      setErrorMsg('Pass threshold must be between 1 and 100.');
      return;
    }
    const deadlineMinutes = Number(deadlineMinutesInput);
    if (!Number.isFinite(deadlineMinutes) || deadlineMinutes <= 0) {
      setErrorMsg('Deadline must be strictly in the future.');
      return;
    }
    if (!salt.trim()) {
      setErrorMsg('Please provide or generate a commitment salt.');
      return;
    }
    if (questions.some((q) => !q.prompt.trim())) {
      setErrorMsg('Every trivia question needs a prompt.');
      return;
    }
    if (!commitBytes) {
      setErrorMsg('Commitment hash is still computing; please retry.');
      return;
    }

    setSubmitting(true);
    setCreatedTxHash(null);
    try {
      const deadline =
        client.getNow() + BigInt(Math.round(deadlineMinutes * 60));

      const formattedQuestions: TriviaQuestion[] = questions.map((q, idx) => ({
        id: `q-${idx + 1}`,
        prompt: q.prompt.trim(),
        options: q.options,
      }));

      let activeCommitBytes = commitBytes;
      let serverDraftId: string | null = null;

      // In live Testnet mode, create salt & commitment server-side via POST /api/quests
      // so the secret salt never lives in the browser.
      if (!client.isMock && client.createServerQuestDraft) {
        const draft = await client.createServerQuestDraft({
          title: title.trim(),
          description: description.trim(),
          questions: formattedQuestions,
          answerKey: answerKeyArray,
          passThreshold: threshold,
        });
        serverDraftId = draft.draftId;
        activeCommitBytes = hexToBytes(draft.answerCommitHex);
      }

      const { questId, txHash } = await client.createQuest({
        sponsor: activeWallet,
        token: tokenAddress,
        rewardPerPass: parsedReward,
        maxWinners: parsedMaxWinners,
        passThreshold: threshold,
        answerCommit: activeCommitBytes,
        deadline,
        verifier: verifierAddress.trim(),
      });

      if (serverDraftId && client.bindServerQuestDraft) {
        await client.bindServerQuestDraft(serverDraftId, questId);
      }

      client.setQuestMetadata({
        questId,
        title: title.trim(),
        description: description.trim(),
        tokenSymbol,
        tokenDecimals,
        questions: formattedQuestions,
        localAnswerKey: client.isMock ? answerKeyArray : undefined,
        localSalt: client.isMock ? salt : undefined,
      });

      setCreatedTxHash(txHash);
      setSuccessMsg(
        `Quest #${questId.toString()} funded with ${formatTokenAmount(
          parsedReward * BigInt(parsedMaxWinners),
          tokenDecimals,
          tokenSymbol,
        )}.`,
      );
      onCreated(questId);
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
          <h1>Create &amp; Fund a Quest</h1>
          <p>
            Deposit the exact prize pool ({' '}
            <code>reward_per_pass × max_winners</code> ) and commit to{' '}
            <code>sha256(answers || salt)</code> directly in your browser.
          </p>
        </div>
      </div>

      <form className="card" onSubmit={handleSubmit}>
        {errorMsg && <div className="alert alert-error">{errorMsg}</div>}
        {successMsg && (
          <div className="alert alert-success">
            {successMsg}
            <TxLink txHash={createdTxHash} label="Create Quest Tx" />
          </div>
        )}

        <div className="grid-2">
          <div className="field">
            <label htmlFor="quest-title">Quest Title</label>
            <input
              id="quest-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Soroban Protocol 30 Deep Dive"
              required
            />
          </div>

          <div className="field">
            <label htmlFor="quest-token">Prize Token (Testnet SAC)</label>
            <select
              id="quest-token"
              value={selectedTokenIdx}
              onChange={(e) => setSelectedTokenIdx(e.target.value)}
            >
              {availableTokens.map((t, idx) => (
                <option key={t.address} value={String(idx)}>
                  {t.label}
                </option>
              ))}
              <option value="custom">Custom SAC Contract ID (C…)</option>
            </select>
          </div>
        </div>

        {isCustomToken && (
          <div className="field">
            <label htmlFor="custom-token">Custom Token Contract Address</label>
            <input
              id="custom-token"
              className="mono"
              value={customTokenAddress}
              onChange={(e) => setCustomTokenAddress(e.target.value)}
              placeholder="C..."
            />
          </div>
        )}

        <div className="field">
          <label htmlFor="quest-desc">Description</label>
          <textarea
            id="quest-desc"
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        <div className="grid-2">
          <div className="field">
            <label htmlFor="reward-per-pass">
              Reward per Passing Winner ({tokenSymbol})
            </label>
            <input
              id="reward-per-pass"
              value={rewardInput}
              onChange={(e) => setRewardInput(e.target.value)}
              placeholder="25"
            />
          </div>

          <div className="field">
            <label htmlFor="max-winners">Max Winners</label>
            <input
              id="max-winners"
              type="number"
              min={1}
              value={maxWinnersInput}
              onChange={(e) => setMaxWinnersInput(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="pass-threshold">Pass Threshold (%)</label>
            <input
              id="pass-threshold"
              type="number"
              min={1}
              max={100}
              value={passThresholdInput}
              onChange={(e) => setPassThresholdInput(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="deadline-mins">Deadline (minutes from now)</label>
            <input
              id="deadline-mins"
              type="number"
              min={1}
              value={deadlineMinutesInput}
              onChange={(e) => setDeadlineMinutesInput(e.target.value)}
            />
          </div>
        </div>

        <div className="field">
          <label htmlFor="verifier-addr">Backend Verifier Public Key (G…)</label>
          <input
            id="verifier-addr"
            className="mono"
            value={verifierAddress}
            onChange={(e) => setVerifierAddress(e.target.value)}
          />
        </div>

        <div>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: '0.6rem',
            }}
          >
            <strong>Trivia Questions &amp; Secret Answer Key</strong>
            <button
              type="button"
              className="btn btn-sm"
              onClick={addQuestion}
            >
              + Add Question
            </button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {questions.map((q, idx) => (
              <div key={idx} className="question-editor">
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <span style={{ fontWeight: 600, fontSize: '0.88rem' }}>
                    Question {idx + 1}
                  </span>
                  {questions.length > 1 && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => removeQuestion(idx)}
                    >
                      Remove
                    </button>
                  )}
                </div>

                <div className="field">
                  <input
                    value={q.prompt}
                    onChange={(e) =>
                      updateQuestion(idx, { prompt: e.target.value })
                    }
                    placeholder="Question text"
                  />
                </div>

                <div className="grid-2">
                  {q.options.map((opt, optIdx) => (
                    <div key={optIdx} className="field">
                      <input
                        value={opt}
                        onChange={(e) =>
                          updateOption(idx, optIdx, e.target.value)
                        }
                      />
                    </div>
                  ))}
                </div>

                <div className="field" style={{ maxWidth: '180px' }}>
                  <label htmlFor={`correct-${idx}`}>Correct Answer</label>
                  <select
                    id={`correct-${idx}`}
                    value={q.correct}
                    onChange={(e) =>
                      updateQuestion(idx, {
                        correct: e.target.value as DraftQuestion['correct'],
                      })
                    }
                  >
                    <option value="A">A</option>
                    <option value="B">B</option>
                    <option value="C">C</option>
                    <option value="D">D</option>
                  </select>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="grid-2">
          {client.isMock ? (
            <div className="field">
              <label htmlFor="commit-salt">
                Commitment Salt (keep private until reveal)
              </label>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <input
                  id="commit-salt"
                  className="mono"
                  value={salt}
                  onChange={(e) => setSalt(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setSalt(generateRandomSalt(12))}
                >
                  New Salt
                </button>
              </div>
            </div>
          ) : (
            <div className="stat-box">
              <div className="stat-label">Server-Side Salt &amp; Commitment</div>
              <div className="muted" style={{ fontSize: '0.82rem', marginTop: '0.25rem' }}>
                On submit, the verifier generates a random salt server-side,
                stores it in SQLite, and returns only the SHA-256 commitment for
                your wallet to sign.
              </div>
            </div>
          )}

          <div className="stat-box">
            <div className="stat-label">Required Sponsor Deposit</div>
            <div className="stat-value" style={{ fontSize: '1.1rem' }}>
              {totalPool !== null
                ? formatTokenAmount(totalPool, tokenDecimals, tokenSymbol)
                : '—'}
            </div>
            <div className="muted" style={{ fontSize: '0.75rem' }}>
              100% goes to winners or sponsor reclaim (0% house edge)
            </div>
          </div>
        </div>

        {client.isMock && (
          <div className="commit-preview">
            <div className="stat-label">
              Browser-Computed On-Chain Commitment — sha256(&quot;{canonicalAnswers}&quot; || salt)
            </div>
            <div className="mono" style={{ color: 'var(--cyan)' }}>
              {commitHex || 'Computing…'}
            </div>
          </div>
        )}

        <div className="actions-row">
          <button
            type="submit"
            className="btn btn-primary"
            disabled={submitting}
          >
            {submitting ? 'Funding Quest…' : 'Fund Pool & Create Quest'}
          </button>
        </div>
      </form>
    </section>
  );
}
