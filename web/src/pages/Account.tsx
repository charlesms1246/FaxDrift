import { Button } from "../components/ui/button.tsx";
import { useState, type FormEvent } from "react";
import type { LinkRequest, Live } from "../game/types.ts";
import { Connect, Locked, money, Oops, useAction, useGame, useLoad, Wait, who } from "../ui/shared.tsx";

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
          <Button variant="outline" onClick={() => run(async (p) => { await live.claimReward(p); setPaid(await live.rewardPaid(p)); })}>Claim now (you pay gas)</Button>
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

function Devices({ live }: { live: Live }) {
  const { stage, error, run } = useAction();
  const [code, setCode] = useState("");
  const [request, setRequest] = useState<LinkRequest | null>(null);
  const [, setVersion] = useState(0);
  const me = useGame().player();

  const lookUp = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => setRequest(await live.claimLink(code)));
  };

  return (
    <section className="sheet panel">
      <h3>Link a device</h3>
      <p className="warn">Only enter a code shown on a device you are holding. A linked key can make game moves in your name until it expires. It cannot move tokens.</p>
      {stage ? <Wait stage={stage} /> : request ? (
        <>
          <p>Device key <code>{request.sessionKey}</code>, valid until {new Date(request.expiry * 1000).toLocaleDateString()}. Check it matches what the device shows.</p>
          <Button onClick={() => run(async (p) => { await live.authorizeLink(request, p); setRequest(null); setCode(""); })}>Allow this device</Button>
          <Button variant="outline" onClick={() => setRequest(null)}>Cancel</Button>
        </>
      ) : (
        <form className="panel" onSubmit={lookUp}>
          <label>Six-digit code<input inputMode="numeric" pattern="\d{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} /></label>
          <Button variant="outline">Find device</Button>
        </form>
      )}
      <p><small>Pages for a linked device are not yet decrypted on that device.</small></p>
      {live.linkedKeys().map((k) => (
        <p key={k.sessionKey}>
          {who(k.sessionKey, me)}{" "}
          <Button variant="destructive" size="sm" disabled={!!stage} onClick={() => run(async (p) => { await live.revokeLink(k.sessionKey, p); setVersion((v) => v + 1); })}>Revoke</Button>
        </p>
      ))}
      <Oops error={error} />
    </section>
  );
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
      <Locked feature="linking" title="Link a device" open={live && <Devices live={live} />}>Let another device play as you.</Locked>
      <Locked feature="discord" title="Discord">Play from a Discord Activity.</Locked>
      <Locked feature="notion" title="Notion">Play from a Notion page.</Locked>
    </>
  );
}

const MORE = [
  ["#/gallery", "Printed rolls", "Every finished chain, with Verify"],
  ["#/events", "Events", "Daily Roll, Odd One Out, team relay and more"],
  ["#/about", "About", "How it works, limits and credits"],
] as const;

export const Account = () => (
  <>
    <Connect cover={{ title: "Your line", text: "Points, your play-only key, your private test-token balance and linked devices." }}><Mine /></Connect>
    {MORE.map(([href, title, text]) => <a key={href} className="row-link" href={href}><strong>{title}</strong><span>{text}</span></a>)}
  </>
);
