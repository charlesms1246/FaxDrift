import { Button } from "../components/ui/button.tsx";
import { useMemo, useState } from "react";
import { buildDictionary } from "../../../shared/src/dictionary.ts";
import { matchWords } from "../game/search.ts";
import { Oops, useAction, useGame, useLoad, useUnlocked } from "./shared.tsx";

export function Prompts() {
  const unlocked = useUnlocked("communityPrompts");
  return unlocked ? <Ballot /> : null;
}

/** Vote for tomorrow's Daily Roll prompt. Only dictionary words can be proposed, never free text. */
function Ballot() {
  const game = useGame();
  const words = useMemo(() => buildDictionary().words, []);
  const { data, error, reload } = useLoad(() => game.live!.prompts(), [], 15_000);
  const action = useAction();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<number[]>([]);
  const me = game.player();
  const spell = (ids: number[]) => ids.map((id) => words[id]).join(" · ");
  const vote = (ids: number[]) => action.run(async () => {
    await game.live!.votePrompt(data!.day, ids);
    setPicked([]);
    setQuery("");
    reload();
  });
  const off = !me || !data || !!action.stage;

  return (
    <section className="sheet panel">
      <h3>Tomorrow's prompt</h3>
      <p>The top vote opens tomorrow's Daily Roll. One vote each; a new one replaces it.</p>
      {data?.rows.map((row) => (
        <p key={row.words.join()}>
          <strong>{spell(row.words)}</strong> · {row.votes} {row.votes === 1 ? "vote" : "votes"}{" "}
          <Button variant="outline" size="sm" disabled={off} onClick={() => vote(row.words)}>Back it</Button>
        </p>
      ))}
      {data && !data.rows.length && <p>No votes yet.</p>}
      {me ? (
        <>
          <label>Find words<input value={query} maxLength={20} onChange={(e) => setQuery(e.target.value)} /></label>
          <div className="words">
            {matchWords(words, query, picked).map((id) => (
              <Button variant="outline" key={id} disabled={picked.length >= 3} onClick={() => setPicked((p) => [...p, id])}>{words[id]}</Button>
            ))}
          </div>
          {!!picked.length && (
            <p className="received">
              {picked.map((id) => <Button key={id} variant="outline" size="sm" aria-label={`Remove ${words[id]}`} onClick={() => setPicked((p) => p.filter((x) => x !== id))}>{words[id]} ✕</Button>)}
            </p>
          )}
          <Button disabled={off || !picked.length} onClick={() => vote(picked)}>Vote</Button>
        </>
      ) : <p>Connect under Account to vote.</p>}
      <Oops error={action.error ?? error} />
    </section>
  );
}
