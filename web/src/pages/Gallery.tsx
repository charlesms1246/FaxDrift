import { Button } from "../components/ui/button.tsx";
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
      <h1>Printed rolls</h1>
      {!rolls.length && <p>No roll has printed yet. A chain prints when its last page is in.</p>}
      <ul className="rolls">
        {rolls.map((roll) => (
          <li key={roll.id}>
            <a href={`#/roll/${roll.id}`}>
              <Thumb roll={roll} />
              <strong>Roll {roll.id}</strong>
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
        <Button key={award} variant="outline" size="sm" aria-pressed={voted[award] === step} disabled={!me || !!stage}
          onClick={() => run(async () => { await game.vote(id, award, step); setVoted((v) => ({ ...v, [award]: step })); state.reload(); })}>
          {AWARD_NAMES[award]} {tally?.[award][step] ?? 0}
        </Button>
      ))}
    </div>
  );

  return (
    <>
      <div className="roll-head">
      <h1>Roll {id}</h1>
      <span className="rubber slam">printed</span>
      <p><strong>Streak:</strong> {hitStreak(chain)} consecutive readings hit the prompt, counted from the start.</p>
      <p><Button variant="outline" size="sm" onClick={() => run(() => shareCard(chain, spell(chain, chain.promptWords), spell(chain, chain.drawings.flatMap((d) => d.readings.slice(0, 1)).at(-1)?.words ?? [])))}>Save share card</Button></p>
      <p><a href={`#/verify/${id}`}>Verify this roll</a>{!me && " · connect under Account to vote"}</p>
      </div>
      <div className="roll">
      <Sheet from={chain.byGame ? "the house" : who(chain.starter, me)} to="drawer" page={`1/${pages}`}>
        <p className="received">{spell(chain, chain.promptWords)}</p>
        {votes(0, [AWARDS[2]!])}
        {!chain.byGame && <Tip to={chain.starter} />}
      </Sheet>
      {chain.drawings.map((d) => (
        <div className="link" key={d.step}>
          <Sheet from={who(d.drawer, me)} to="reader" page={`${d.step + 1}/${pages}`}>
            {hidden.has(`${id}:${d.step}`) || reported.includes(d.step) ? <p>This page was reported and is hidden.</p>
              : d.code ? <LossyView code={d.code} label={`Blurred drawing at step ${d.step}`} />
              : d.strokes ? <DrawingView strokes={d.strokes} label={`Drawing at step ${d.step}`} replayable autoplay />
              : <p>Blank page: the drawer missed the deadline.</p>}
            {votes(d.step, ["drift"])}
            <Tip to={d.drawer} />
            {(d.strokes || d.code) && !reported.includes(d.step) && (
              <Button variant="destructive" size="sm" onClick={() => run(async () => { await game.report(id, d.step, "offensive"); setReported((r) => [...r, d.step]); })}>
                Report drawing
              </Button>
            )}
          </Sheet>
          {d.readings.map((r, i) => (
            <Sheet key={i} from={who(r.player, me)} to={i === 0 ? "next drawer" : "side branch"} page={`${d.step + 2}/${pages}`}>
              <p className="received">{spell(chain, r.words)}</p>
              {i === 0 && votes(d.step + 1, ["save"])}
              <Tip to={r.player} />
            </Sheet>
          ))}
        </div>
      ))}
      </div>
      <Locked feature="tips" title="Tips">Send the author of a page some cUSDT; only the two of you see how much.</Locked>
      <section className="sheet points">
        <h3>Points</h3>
        {points.size === 0 && <p>Nobody scored on this one. That is some drift.</p>}
        <table><tbody>
          {[...points].map(([player, p]) => <tr key={player}><th>{who(player, me)}</th><td>relay {p.relay}</td><td>rarity {p.rarity}</td></tr>)}
        </tbody></table>
      </section>
      <Oops error={actionError} />
    </>
  );
}

export function Verify({ id }: { id: string }) {
  const game = useGame();
  const { data, error } = useLoad(() => game.verify(id), [id]);
  if (!data) return error ? <Oops error={error} /> : <Wait stage="Checking signatures and hashes" />;
  return (
    <section className="sheet verify">
      <h1>Verify roll {id}</h1>
      <p>No wallet needed.</p>
      <p><strong>Cannot be recomputed here:</strong> the random draws themselves (prompt cards, slot positions, decoy words). They come from FHE.rand on-chain and are trusted to the KMS threshold, not a VRF. The checks below test that the revealed values are signed and consistent with the card rules.</p>
      <ul className="checks">
        {data.map((c, i) => <li key={i} data-ok={c.ok}><b>{c.ok ? "PASS" : "FAIL"}</b> {c.label}<small>{c.detail}</small></li>)}
      </ul>
      <a href={`#/roll/${id}`}>Back to the roll</a>
    </section>
  );
}
