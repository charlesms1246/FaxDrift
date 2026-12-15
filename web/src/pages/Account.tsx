import { Btn } from "../ui/kit.tsx";
import { useState } from "react";
import type { Live } from "../game/types.ts";
import { Connect, money, Oops, useAction, useGame, useLoad, Wait, who } from "../ui/shared.tsx";
import { DISCLAIMER } from "../config.ts";

function Wallet({ live }: { live: Live }) {
  const { stage, error, run } = useAction();
  const [balance, setBalance] = useState<bigint | null>(null);
  const [paid, setPaid] = useState<bigint | null>(null);
  const earned = useLoad(() => live.rewardEarned(), [], 15_000);
  if (stage) return <Wait stage={stage} />;
  return (
    <details className="tile fold">
      <summary>Wallet and rewards</summary>
      <div className="col">
        <p>Balance: {balance === null ? "hidden" : money(balance)}</p>
        <Btn tone="steel" onClick={() => run(async (p) => setBalance(await live.balance(p)))}>Show my balance</Btn>
        <Btn tone="steel" onClick={() => run(async (p) => { await live.faucet(p); setBalance(await live.balance(p)); })}>Get test tokens</Btn>
        <p>Earned: {money(earned.data ?? 0n)}{paid !== null && ` · received ${money(paid)}`}</p>
        {!!earned.data && <Btn tone="steel" onClick={() => run(async (p) => setPaid(await live.rewardPaid(p)))}>Show what reached me</Btn>}
        <Oops error={error} />
      </div>
    </details>
  );
}

function Stats({ live }: { live: Live }) {
  const me = useGame().player()!;
  const { data } = useLoad(() => live.playerStats(me), [me], 15_000);
  if (!data) return null;
  return <p className="stats"><b>{data.streak}</b> day streak · <b>{data.season.total}</b> this week · <b>{data.allTime.total}</b> all time</p>;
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
      <section className="tile">
        <h1>{who(me, null)}</h1>
        <p className="stats"><b>{score.data ? score.data.relay + score.data.rarity : "…"}</b> points</p>
        {live && <Stats live={live} />}
        {session && <Btn tone="danger" disabled={!!stage} onClick={() => run(async () => { await game.revokeSession(); location.hash = "#/"; })}>Sign out this device</Btn>}
        <Oops error={error} />
      </section>
      {live && <Wallet live={live} />}
    </>
  );
}

const MORE = [
  ["#/gallery", "Finished chains"],
  ["#/community", "Community rooms"],
  ["#/about", "About and credits"],
] as const;

export const Account = () => (
  <>
    <Connect cover={{ title: "Your account", text: "Connect to see your points." }}><Mine /></Connect>
    <nav className="list" aria-label="More">
      {MORE.map(([href, title]) => <a key={href} className="row-link" href={href}>{title}</a>)}
    </nav>
    <p className="legal">{DISCLAIMER}</p>
  </>
);
