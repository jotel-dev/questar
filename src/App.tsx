import { FundingPanel } from './components/FundingPanel';
import { useCallback, useEffect, useState } from 'react';
import { Navbar, type NavPage } from './components/Navbar';
import { StakeModal } from './components/StakeModal';
import {
  clearCachedSession,
  ensureApiSession,
  fetchPracticeQuestions,
  requestRoundQuestions,
  submitPracticeAnswers,
  submitRoundAnswers,
  type Category,
  type ProfileRoundSummary,
  type RoundCategory,
} from './lib/api';
import {
  mapContractError,
  questarContract,
  type OnChainRound,
  type RevealData,
  type TokenAccounting,
  type TokenConfig,
} from './lib/questarContract';
import {
  connectWalletModal,
  disconnectWallet,
  signMessageWithWallet,
  signTransactionWithWallet,
} from './lib/wallet';
import { History } from './pages/History';
import { HowItWorks } from './pages/HowItWorks';
import { Home } from './pages/Home';
import { Leaderboard } from './pages/Leaderboard';
import { Profile } from './pages/Profile';
import { Quiz, type ActiveQuizSession } from './pages/Quiz';
import { Results, type QuizResultView } from './pages/Results';

export function App() {
  const [page, setPage] = useState<NavPage>('home');
  const [walletAddress, setWalletAddress] = useState<string | null>(null);
  const [walletName, setWalletName] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);

  const [accounting, setAccounting] = useState<TokenAccounting | null>(null);
  const [tokenConfig, setTokenConfig] = useState<TokenConfig | null>(null);
  const [owedStroops, setOwedStroops] = useState<bigint>(0n);
  const [activeRound, setActiveRound] = useState<OnChainRound | null>(null);
  const [loadingChain, setLoadingChain] = useState(true);
  const [chainError, setChainError] = useState<string | null>(null);

  const [stakeAmount, setStakeAmount] = useState('2');
  const [stakeModalOpen, setStakeModalOpen] = useState(false);
  const [stakeModalCategory, setStakeModalCategory] = useState<RoundCategory>('Mathematics');

  const [quizSession, setQuizSession] = useState<ActiveQuizSession | null>(null);
  const [submittingQuiz, setSubmittingQuiz] = useState(false);
  const [submitQuizError, setSubmitQuizError] = useState<string | null>(null);

  const [resultView, setResultView] = useState<QuizResultView | null>(null);
  const [withdrawTxHash, setWithdrawTxHash] = useState<string | null>(null);

  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [lastActionTx, setLastActionTx] = useState<{ label: string; txHash: string } | null>(null);

  const refreshChainState = useCallback(async (addr: string | null) => {
    setLoadingChain(true);
    setChainError(null);
    try {
      const [acct, cfg] = await Promise.all([
        questarContract.getAccounting(),
        questarContract.getTokenConfig(),
      ]);
      setAccounting(acct);
      setTokenConfig(cfg);

      if (addr) {
        const [owed, activeId] = await Promise.all([
          questarContract.getOwed(addr),
          questarContract.getActiveRound(addr),
        ]);
        setOwedStroops(owed);
        if (activeId) {
          const r = await questarContract.getRound(activeId);
          setActiveRound(r);
        } else {
          setActiveRound(null);
        }
      } else {
        setOwedStroops(0n);
        setActiveRound(null);
      }
    } catch (err) {
      setChainError(mapContractError(err));
    } finally {
      setLoadingChain(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([questarContract.getAccounting(), questarContract.getTokenConfig()])
      .then(async ([acct, cfg]) => {
        if (cancelled) return;
        setAccounting(acct);
        setTokenConfig(cfg);
        setChainError(null);
        if (walletAddress) {
          const [owed, activeId] = await Promise.all([
            questarContract.getOwed(walletAddress),
            questarContract.getActiveRound(walletAddress),
          ]);
          if (cancelled) return;
          setOwedStroops(owed);
          const round = activeId ? await questarContract.getRound(activeId) : null;
          if (!cancelled) setActiveRound(round);
        } else {
          setOwedStroops(0n);
          setActiveRound(null);
        }
      })
      .catch((err) => {
        if (!cancelled) setChainError(mapContractError(err));
      })
      .finally(() => {
        if (!cancelled) setLoadingChain(false);
      });
    return () => {
      cancelled = true;
    };
  }, [walletAddress]);

  async function handleConnectWallet(): Promise<void> {
    setActionError(null);
    setConnecting(true);
    try {
      const connected = await connectWalletModal();
      setWalletAddress(connected.address);
      setWalletName(connected.walletName);
    } catch (err) {
      setActionError(mapContractError(err));
      throw err;
    } finally {
      setConnecting(false);
    }
  }

  async function handleDisconnectWallet(): Promise<void> {
    await disconnectWallet();
    clearCachedSession();
    setWalletAddress(null);
    setWalletName(null);
    setOwedStroops(0n);
    setActiveRound(null);
    setActionError(null);
  }

  async function getAuthenticatedToken(address: string): Promise<string> {
    return ensureApiSession(address, (message) =>
      signMessageWithWallet(message, address, questarContract.config.networkPassphrase),
    );
  }

  async function loadStakedRoundQuestions(
    address: string,
    roundId: string,
    category: RoundCategory,
    stakeStroops?: string,
    stakeTxHash?: string | null,
    onProgress?: (msg: string) => void,
  ): Promise<void> {
    onProgress?.('Authenticating session via SEP-53 wallet signature...');
    const token = await getAuthenticatedToken(address);

    onProgress?.('Verifier committing SHA-256 hash on Stellar Testnet & awaiting confirmation...');
    const qResp = await requestRoundQuestions(token, roundId, category);

    setQuizSession({
      mode: 'staked',
      roundId: qResp.roundId,
      category: qResp.category,
      stakeStroops,
      stakeTxHash: stakeTxHash ?? null,
      commitmentHash: qResp.commitmentHash,
      commitTxHash: qResp.commitTxHash,
      submissionDeadline: qResp.submissionDeadline,
      questions: qResp.questions,
    });
    setSubmitQuizError(null);
    setWithdrawTxHash(null);
    setStakeModalOpen(false);
    setPage('quiz');
  }

  async function handleConfirmStake(params: {
    category: RoundCategory;
    amountStroops: bigint;
    onProgress: (step: string) => void;
  }): Promise<void> {
    if (!walletAddress) throw new Error('Connect a Stellar Testnet wallet first.');

    params.onProgress('Checking your Testnet XLM balance...');
    const balance = await questarContract.getXlmBalance(walletAddress).catch(() => null);
    if (balance !== null && balance <= params.amountStroops) {
      throw new Error('Your wallet needs enough test XLM for the stake and network fees. Choose a smaller stake or add test XLM.');
    }
    params.onProgress('Sign the XLM stake transaction in your wallet...');
    let stakeResult: { roundId: string; txHash: string };
    try {
      stakeResult = await questarContract.stake(
        walletAddress,
        params.amountStroops,
        signTransactionWithWallet,
      );
    } catch (err) {
      throw new Error(mapContractError(err), { cause: err });
    }

    await refreshChainState(walletAddress);
    await loadStakedRoundQuestions(
      walletAddress,
      stakeResult.roundId,
      params.category,
      params.amountStroops.toString(),
      stakeResult.txHash,
      params.onProgress,
    );
  }

  async function handleResumeRound(roundId: string, category: RoundCategory): Promise<void> {
    if (!walletAddress) {
      setActionError('Connect your wallet first.');
      return;
    }
    setActionError(null);
    setActionBusy(true);
    try {
      const round = await questarContract.getRound(roundId);
      await loadStakedRoundQuestions(
        walletAddress,
        roundId,
        category,
        round?.stake.toString(),
        null,
      );
    } catch (err) {
      setActionError(mapContractError(err));
    } finally {
      setActionBusy(false);
    }
  }

  async function handleStartPractice(category: Category): Promise<void> {
    const res = await fetchPracticeQuestions(category);
    setQuizSession({
      mode: 'practice',
      practiceSessionId: res.sessionId,
      category: res.category,
      questions: res.questions,
    });
    setSubmitQuizError(null);
    setPage('quiz');
  }

  async function handleSubmitQuiz(answers: Array<number | null>): Promise<void> {
    if (!quizSession) return;
    setSubmitQuizError(null);
    setSubmittingQuiz(true);
    try {
      if (quizSession.mode === 'practice') {
        const res = await submitPracticeAnswers(quizSession.practiceSessionId!, answers);
        setResultView({
          mode: 'practice',
          category: quizSession.category,
          score: res.score,
          total: res.total,
          questions: quizSession.questions,
          playerAnswers: answers,
          practiceCorrectAnswers: res.correctAnswers,
          reveal: null,
        });
        setPage('results');
        return;
      }

      if (!walletAddress || !quizSession.roundId) {
        throw new Error('Wallet session is missing.');
      }

      const token = await getAuthenticatedToken(walletAddress);
      const res = await submitRoundAnswers(token, quizSession.roundId, answers);
      setResultView({
        mode: 'staked',
        roundId: res.roundId,
        category: quizSession.category,
        score: res.score,
        total: res.total,
        stakeStroops: quizSession.stakeStroops,
        payoutStroops: res.payoutStroops,
        settlementStatus: res.settlementStatus,
        stakeTxHash: quizSession.stakeTxHash ?? null,
        commitTxHash: quizSession.commitTxHash ?? null,
        resolveTxHash: res.resolveTxHash,
        commitmentHash: res.commitmentHash,
        questions: quizSession.questions,
        playerAnswers: answers,
        reveal: res.reveal,
      });
      setPage('results');
      void refreshChainState(walletAddress);
    } catch (err) {
      setSubmitQuizError(mapContractError(err));
    } finally {
      setSubmittingQuiz(false);
    }
  }

  async function handleWithdraw(): Promise<void> {
    if (!walletAddress) return;
    setActionError(null);
    setActionBusy(true);
    try {
      const { txHash } = await questarContract.withdraw(walletAddress, signTransactionWithWallet);
      setWithdrawTxHash(txHash);
      setLastActionTx({ label: 'XLM withdrawal', txHash });
      await refreshChainState(walletAddress);
    } catch (err) {
      setActionError(mapContractError(err));
    } finally {
      setActionBusy(false);
    }
  }

  async function handleClaimTimeout(roundId: string): Promise<void> {
    if (!walletAddress) return;
    setActionError(null);
    setActionBusy(true);
    try {
      const { txHash } = await questarContract.claimTimeout(
        walletAddress,
        roundId,
        signTransactionWithWallet,
      );
      setLastActionTx({ label: `Timeout refund for Round #${roundId}`, txHash });
      await refreshChainState(walletAddress);
    } catch (err) {
      setActionError(mapContractError(err));
    } finally {
      setActionBusy(false);
    }
  }

  const handleRevealLoaded = useCallback(
    (reveal: RevealData, resolveTxHash: string | null) => {
      setResultView((prev) => {
        if (!prev || prev.roundId !== reveal.roundId) return prev;
        return {
          ...prev,
          settlementStatus: 'confirmed',
          resolveTxHash: resolveTxHash ?? prev.resolveTxHash,
          reveal,
        };
      });
      void refreshChainState(walletAddress);
    },
    [refreshChainState, walletAddress],
  );

  function handleInspectProfileReveal(round: ProfileRoundSummary) {
    if (!round.reveal) return;
    setWithdrawTxHash(null);
    setResultView({
      mode: 'staked',
      roundId: round.roundId,
      category: round.category,
      score: round.score ?? 0,
      total: round.reveal.questions.length,
      stakeStroops: round.stakeStroops,
      payoutStroops: round.payoutStroops ?? '0',
      settlementStatus: 'confirmed',
      commitTxHash: round.commitTxHash,
      resolveTxHash: round.resolveTxHash,
      commitmentHash: round.commitmentHash,
      questions: round.reveal.questions,
      playerAnswers: Array.from({ length: round.reveal.questions.length }, () => null),
      reveal: round.reveal,
    });
    setPage('results');
  }

  function canLeaveQuiz() {
    return page !== 'quiz' || (!submittingQuiz && window.confirm('Leave this round? Your answers on this device will be lost.'));
  }

  return (
    <>
      <Navbar
        currentPage={page}
        onNavigate={(next) => {
          if (!canLeaveQuiz()) return;
          setActionError(null);
          setPage(next);
        }}
        onStartNow={() => {
          if (!canLeaveQuiz()) return;
          setPage('home');
          setStakeModalCategory('Mathematics');
          setStakeModalOpen(true);
        }}
        walletAddress={walletAddress}
        walletName={walletName}
        connecting={connecting}
        owedStroops={owedStroops}
        walletError={actionError}
        onDismissWalletError={() => setActionError(null)}
        onConnect={() => void handleConnectWallet().catch(() => {})}
        onDisconnect={() => {
          if (!canLeaveQuiz()) return;
          if (page === 'quiz') setPage('home');
          void handleDisconnectWallet();
        }}
      >
        {walletAddress && !stakeModalOpen && <FundingPanel key={walletAddress} address={walletAddress} />}
        {page === 'home' && (
          <Home
            stakeAmount={stakeAmount}
            onStakeAmount={setStakeAmount}
            contractId={questarContract.config.contractId}
            walletAddress={walletAddress}
            accounting={accounting}
            tokenConfig={tokenConfig}
            owedStroops={owedStroops}
            activeRound={activeRound}
            loadingChain={loadingChain}
            chainError={chainError}
            actionBusy={actionBusy}
            actionError={null}
            onRefreshChain={() => void refreshChainState(walletAddress)}
            onOpenStakeModal={(cat) => {
              setStakeModalCategory(cat);
              setStakeModalOpen(true);
            }}
            onStartPractice={handleStartPractice}
            onResumeRound={handleResumeRound}
            onWithdraw={handleWithdraw}
            onClaimTimeout={handleClaimTimeout}
            onNavigateLeaderboard={() => setPage('leaderboard')}
          />
        )}

        {page === 'quiz' && quizSession && (
          <Quiz
            key={quizSession.roundId ?? quizSession.practiceSessionId ?? 'quiz'}
            session={quizSession}
            submitting={submittingQuiz}
            submitError={submitQuizError}
            onSubmit={handleSubmitQuiz}
            onExit={() => { if (canLeaveQuiz()) setPage('home'); }}
          />
        )}

        {page === 'results' && resultView && (
          <Results
            result={resultView}
            walletAddress={walletAddress}
            owedStroops={owedStroops}
            withdrawTxHash={withdrawTxHash}
            actionBusy={actionBusy}
            actionError={null}
            onWithdraw={handleWithdraw}
            onRevealLoaded={handleRevealLoaded}
            onPlayAgain={() => {
              setWithdrawTxHash(null);
              setPage('home');
            }}
          />
        )}

        {page === 'leaderboard' && <Leaderboard />}
        {page === 'guide' && <HowItWorks />}

        {page === 'profile' && (
          <Profile
            walletAddress={walletAddress}
            owedStroops={owedStroops}
            activeRound={activeRound}
            actionBusy={actionBusy}
            actionError={null}
            lastActionTx={lastActionTx}
            onConnectWallet={() => void handleConnectWallet().catch(() => {})}
            onWithdraw={handleWithdraw}
            onClaimTimeout={handleClaimTimeout}
            onResumeRound={handleResumeRound}
            onInspectRoundReveal={handleInspectProfileReveal}
            onRefreshChain={() => void refreshChainState(walletAddress)}
          />
        )}

        {page === 'history' && (
          <History
            walletAddress={walletAddress}
            activeRound={activeRound}
            actionBusy={actionBusy}
            onConnectWallet={() => void handleConnectWallet().catch(() => {})}
            onResumeRound={handleResumeRound}
            onClaimTimeout={handleClaimTimeout}
            onInspectRoundReveal={handleInspectProfileReveal}
            onRefreshChain={() => void refreshChainState(walletAddress)}
          />
        )}
      </Navbar>

      <StakeModal
        key={`${stakeModalOpen ? 'open' : 'closed'}-${stakeModalCategory}`}
        open={stakeModalOpen}
        initialCategory={stakeModalCategory}
        initialAmount={stakeAmount}
        walletAddress={walletAddress}
        tokenConfig={tokenConfig}
        accounting={accounting}
        activeRoundId={activeRound?.status === 'Open' ? activeRound.id : null}
        onClose={() => setStakeModalOpen(false)}
        onConnectWallet={handleConnectWallet}
        onConfirmStake={handleConfirmStake}
        onResumeActiveRound={handleResumeRound}
      />
    </>
  );
}
