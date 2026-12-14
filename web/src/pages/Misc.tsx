import { DISCLAIMER } from "../config.ts";
import { Connect, Locked, Oops, useAction, useGame, useLoad, who } from "../ui/shared.tsx";

export function Events() {
  return (
    <>
      <h2>Events</h2>
      <Locked feature="events" title="Daily Roll">One shared pool a day, three turns each.</Locked>
      <Locked feature="events" title="Time Trial">Short deadlines, speed bonus.</Locked>
      <Locked feature="events" title="Streak">One long chain that survives while readers stay on target.</Locked>
      <Locked feature="events" title="Team relay">Two teams, one prompt.</Locked>
      <Locked feature="leaderboard" title="Leaderboard">Weekly seasons, ranks and badges.</Locked>
    </>
  );
}

function Mine() {
  const game = useGame();
  const me = game.player()!;
  const { run, error, stage } = useAction();
  const score = useLoad(() => game.score(me), [me]);
  const session = game.session();
  return (
    <section className="sheet">
      <h2>Your line: {who(me, null)}</h2>
      <p>Relay points {score.data?.relay ?? "…"} · Rarity points {score.data?.rarity ?? "…"}</p>
      {session ? (
        <>
          <p>Play-only key {who(session.sessionKey, me)}, expires {new Date(session.expiry * 1000).toLocaleDateString()}.</p>
          <button className="danger" disabled={!!stage} onClick={() => run(async () => { await game.revokeSession(); location.hash = "#/"; })}>Revoke this key</button>
        </>
      ) : <p>No play key on this device.</p>}
      <Oops error={error} />
      <Locked feature="ports" title="Linked apps">Play from a Discord Activity or a Notion page.</Locked>
    </section>
  );
}
export const Account = () => <Connect><Mine /></Connect>;

export function About() {
  return (
    <section className="sheet">
      <h2>About Fax Drift</h2>
      <p>A telephone drawing game where only the next player can read your page. Words, cards and drawing keys are encrypted on-chain until the roll prints.</p>
      <p><strong>Limits.</strong> Who handed you a page is public. A reader can screenshot what they receive. Two different word ids can rarely spell the same word, and then a relay hit can be missed.</p>
      <p>{DISCLAIMER}</p>
    </section>
  );
}
