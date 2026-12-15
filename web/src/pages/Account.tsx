import { Button } from "../components/ui/button.tsx";
import { useState } from "react";
import type { Live } from "../game/types.ts";
import { Connect, money, Oops, useAction, useGame, useLoad, Wait, who } from "../ui/shared.tsx";

function Wallet({ live }: { live: Live }) {
  const { stage, error, run } = useAction();
  const [balance, setBalance] = useState<bigint | null>(null);
  const [paid, setPaid] = useState<bigint | null>(null);
  const earned = useLoad(() => live.rewardEarned(), [], 15_000);
  if (stage) return <Wait stage={stage} />;
  return (
    <section className="sheet panel">
      <h3>Private balance</h3>
      <p>{balance === null ? "Hidden. Only you can decrypt it." : money(balance)}</p>
      <Button variant="outline" onClick={() => run(async (p) => setBalance(await live.balance(p)))}>Show my balance</Button>
      <Button variant="outline" onClick={() => run(async (p) => { await live.faucet(p); setBalance(await live.balance(p)); })}>Get test cUSDT (you pay gas)</Button>
      <h3>Rewards</h3>
      <p>Earned {money(earned.data ?? 0n)}{paid !== null && ` · reached you ${money(paid)}`}</p>
      <p><small>Payouts are sent automatically, within daily limits. What is not paid today stays owed.</small></p>
      {!!earned.data && (
        <>
          <Button variant="outline" onClick={() => run(async (p) => setPaid(await live.rewardPaid(p)))}>Show what reached me</Button>
          <Button variant="outline" size="sm" onClick={() => run(async (p) => { await live.claimReward(p); setPaid(await live.rewardPaid(p)); })}>Not arrived? Claim it yourself (you pay gas)</Button>
        </>
      )}
      <Oops error={error} />
    </section>
  );
}

function Stats({ live }: { live: Live }) {
  const me = useGame().player()!;
  const { data } = useLoad(() => live.playerStats(me), [me], 15_000);
  if (!data) return null;
  return <p>Day streak {data.streak} · This week {data.season.total} points · All time {data.allTime.total}</p>;
}

function Mine() {
  const game = useGame();
  const me = game.player()!;
  const { run, error, stage } = useAction();
  const score = useLoad(() => game.score(me), [me]);
  const session = game.session();
  const live = game.live;
  return (
    <>
      <section className="sheet">
        <h2>Your line: {who(me, null)}</h2>
        <p>Relay points {score.data?.relay ?? "…"} · Rarity points {score.data?.rarity ?? "…"}</p>
        {live && <Stats live={live} />}
        {session ? (
          <>
            <p>Play-only key {who(session.sessionKey, me)}, expires {new Date(session.expiry * 1000).toLocaleDateString()}.</p>
            <Button variant="destructive" disabled={!!stage} onClick={() => run(async () => { await game.revokeSession(); location.hash = "#/"; })}>Revoke this key</Button>
          </>
        ) : <p>No play key on this device.</p>}
        <Oops error={error} />
      </section>
      {live && <Wallet live={live} />}
    </>
  );
}

const MORE = [
  ["#/gallery", "Printed rolls", "Every finished chain, with Verify"],
  ["#/about", "About", "How it works, limits and credits"],
] as const;

export const Account = () => (
  <>
    <Connect cover={{ title: "Your line", text: "Points, your play-only key, your private test-token balance and rewards." }}><Mine /></Connect>
    {MORE.map(([href, title, text]) => <a key={href} className="row-link" href={href}><strong>{title}</strong><span>{text}</span></a>)}
  </>
);
