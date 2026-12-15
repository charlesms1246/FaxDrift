import { Btn } from "../ui/kit.tsx";
import { useState } from "react";
import { scoreChain } from "../../../shared/src/score.ts";
import { wordsFor } from "../game/dictionaries.ts";
import { AWARDS, type Award, type Cover, type PrintedChain } from "../game/types.ts";
import { DrawingView } from "../draw/DrawingView.tsx";
import { LossyView } from "../draw/LossyView.tsx";
import { hitStreak } from "../game/streak.ts";
import { shareCard } from "../ui/share.ts";
import { Tip } from "../ui/Tip.tsx";
import { Locked, Oops, Sheet, useAction, useGame, useLoad, Wait, who } from "../ui/shared.tsx";

const AWARD_NAMES: Record<Award, string> = { drift: "Best drift", save: "Best save", prompt: "Best prompt" };

const spell = (chain: { dictHash: PrintedChain["dictHash"] }, ids: number[]) => {
  const words = wordsFor(chain.dictHash);
  return ids.length ? ids.map((id) => words?.[id] ?? `#${id}`).join(" · ") : "(blank)";
};

/** The first drawing of a roll, as its cover. */
function Thumb({ roll }: { roll: Cover }) {
  const label = `First drawing of roll ${roll.id}`;
  if (roll.code) return <span className="thumb"><LossyView code={roll.code} label={label} /></span>;
  return roll.strokes ? <span className="thumb"><DrawingView strokes={roll.strokes} label={label} /></span> : <span className="thumb blank">blank roll</span>;
}

export function Gallery() {
  const game = useGame();
  const [early, setEarly] = useState<Cover[]>([]);
  const state = useLoad(() => game.covers(setEarly), [], 30_000);
  const rolls = state.data ?? (early.length ? early : null);
  if (!rolls) return state.error ? <Oops error={state.error} /> : <Wait stage="Unrolling the prints" />;
  return (
    <>
      <h1>Finished chains</h1>
      {!rolls.length && <p>Nothing has printed yet. A chain prints when its last page is in.</p>}
      <ul className="rolls">
        {rolls.map((roll) => (
          <li key={roll.id}>
            <a href={`#/roll/${roll.id}`}>
              <Thumb roll={roll} />
              <mark>{spell(roll, roll.prompt)}</mark>
              <span>ended as {spell(roll, roll.ending)}</span>
            </a>
          </li>
        ))}
      </ul>
    </>
  );
}

export function Roll({ id }: { id: string }) {
  const game = useGame();
  const { error: actionError, run, stage } = useAction();
  const [voted, setVoted] = useState<Partial<Record<Award, number>>>({});
  const [reported, setReported] = useState<number[]>([]);
  const state = useLoad(async () => ({
    chain: await game.print(id),
    tally: await game.tally(id).catch(() => null),
    hidden: await game.hiddenPages().catch(() => new Set<string>()),
  }), [id]);
  if (!state.data) return state.error ? <Oops error={state.error} /> : <Wait stage="Printing the roll" />;
  const { chain, tally, hidden } = state.data;
  const me = game.player();
  const points = scoreChain(chain);
  const pages = String(chain.length);

  const votes = (step: number, awards: Award[]) => (
    <div className="awards">
      {awards.map((award) => (
        <Btn tone="steel" small key={award} aria-pressed={voted[award] === step} disabled={!me || !!stage}
          onClick={() => run(async () => { await game.vote(id, award, step); setVoted((v) => ({ ...v, [award]: step })); state.reload(); })}>
          {AWARD_NAMES[award]} {tally?.[award][step] ?? 0}
        </Btn>
      ))}
    </div>
  );

  return (
    <>
      <div className="roll-head">
      <h1>Printed chain</h1>
      <p className="stats"><b>{hitStreak(chain)}</b> in a row stayed on target</p>
      <p><Btn tone="steel" small onClick={() => run(() => shareCard(chain, spell(chain, chain.promptWords), spell(chain, chain.drawings.flatMap((d) => d.readings.slice(0, 1)).at(-1)?.words ?? [])))}>Save share card</Btn></p>
      {!me && <p className="note">Connect to vote.</p>}
      </div>
      <div className="roll">
      <Sheet from={chain.byGame ? "the house" : who(chain.starter, me)} page={`1/${pages}`}>
        <p className="received">{spell(chain, chain.promptWords)}</p>
        {votes(0, [AWARDS[2]!])}
        {!chain.byGame && <Tip to={chain.starter} />}
      </Sheet>
      {chain.drawings.map((d) => (
        <div className="link" key={d.step}>
          <Sheet from={who(d.drawer, me)} page={`${d.step + 1}/${pages}`}>
            {hidden.has(`${id}:${d.step}`) || reported.includes(d.step) ? <p>This page was reported and is hidden.</p>
              : d.code ? <LossyView code={d.code} label={`Blurred drawing at step ${d.step}`} />
              : d.strokes ? <DrawingView strokes={d.strokes} label={`Drawing at step ${d.step}`} replayable autoplay />
              : <p>Blank page: the drawer missed the deadline.</p>}
            {votes(d.step, ["drift"])}
            <Tip to={d.drawer} />
            {(d.strokes || d.code) && !reported.includes(d.step) && (
              <Btn tone="danger" small onClick={() => run(async () => { await game.report(id, d.step, "offensive"); setReported((r) => [...r, d.step]); })}>
                Report drawing
              </Btn>
            )}
          </Sheet>
          {d.readings.map((r, i) => (
            <Sheet key={i} from={who(r.player, me)} page={`${d.step + 2}/${pages}`}>
              <p className="received">{spell(chain, r.words)}</p>
              {i === 0 && votes(d.step + 1, ["save"])}
              <Tip to={r.player} />
            </Sheet>
          ))}
        </div>
      ))}
      </div>
      <section className="tile points">
        <h2>Points</h2>
        {points.size === 0 && <p>Nobody scored on this one. That is some drift.</p>}
        <table><tbody>
          {[...points].map(([player, p]) => <tr key={player}><th>{who(player, me)}</th><td>{p.relay + p.rarity}</td></tr>)}
        </tbody></table>
      </section>
      <a className="soft-link" href={`#/verify/${id}`}>Check this chain</a>
      <Oops error={actionError} />
    </>
  );
}

export function Verify({ id }: { id: string }) {
  const game = useGame();
  const { data, error } = useLoad(() => game.verify(id), [id]);
  if (!data) return error ? <Oops error={error} /> : <Wait stage="Checking signatures and hashes" />;
  return (
    <section className="tile verify">
      <h1>Check this chain</h1>
      <p>No wallet needed. The random card draws cannot be recomputed here; the checks below test that what was revealed is signed and consistent.</p>
      <ul className="checks">
        {data.map((c, i) => <li key={i} data-ok={c.ok}><b>{c.ok ? "PASS" : "FAIL"}</b> {c.label}<small>{c.detail}</small></li>)}
      </ul>
      <Btn tone="steel" href={`#/roll/${id}`}>Back to the roll</Btn>
    </section>
  );
}
