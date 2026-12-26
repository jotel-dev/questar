export function HowItWorks() {
  return <section className="card stack guide">
    <h1>How It Works</h1>
    <ol>
      <li><strong>Connect your wallet.</strong> Switch to Stellar Testnet and fund your address with free test XLM.</li>
      <li><strong>Choose a stake.</strong> Pick a category and sign the stake transaction. The contract reserves the maximum payout.</li>
      <li><strong>Answer ten questions.</strong> Sign in with your wallet and submit your answers before the deadline.</li>
      <li><strong>Check your result.</strong> After settlement, verify the reveal and withdraw any credited XLM.</li>
    </ol>
    <h2>Frequently asked questions</h2>
    <details><summary>What is commit-reveal?</summary><p>Before you see the questions, the verifier records a fingerprint of the questions, answer key and secret salt on Stellar. After settlement, your browser checks that the revealed material matches that fingerprint.</p></details>
    <details><summary>What if my round is stuck?</summary><p>If the round is still open 7,200 seconds (two hours) after staking, open Profile and claim a timeout refund. The contract’s <code>claim_timeout</code> returns your stake directly to your wallet.</p></details>
    <details><summary>Is this real money?</summary><p>No. Questar runs on Stellar Testnet. Test XLM has no monetary value.</p></details>
  </section>;
}
