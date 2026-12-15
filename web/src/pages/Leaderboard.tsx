import { Btn } from "../ui/kit.tsx";
import { useState } from "react";
import { Oops, useGame, useLoad, Wait, who, useUnlocked } from "../ui/shared.tsx";

const Rolls = () => <a className="row-link" href="#/gallery">Finished chains</a>;

export function Leaderboard() {
  const game = useGame();
  const unlocked = useUnlocked("leaderboard");
  if (!unlocked) return <><section className="tile"><h1>Ranks</h1><p>Ranks appear once you play for real.</p></section><Rolls /></>;
  return <Ranks />;
}

function Ranks() {
  const game = useGame();
  const [season, setSeason] = useState<"current" | "all">("current");
  const { data, error } = useLoad(() => game.live!.leaderboard(season), [season], 15_000);
  return (
    <section className="tile">
      <h1>Ranks</h1>
      <div className="awards">
        <Btn tone="steel" aria-pressed={season === "current"} onClick={() => setSeason("current")}>This week</Btn>
        <Btn tone="steel" aria-pressed={season === "all"} onClick={() => setSeason("all")}>All time</Btn>
      </div>
      {!data && !error && <Wait stage="Tallying the rolls" />}
      {data && !data.rows.length && <p>No points yet this time.</p>}
      {!!data?.rows.length && (
        <table>
          <thead><tr><th>Player</th><th>Points</th></tr></thead>
          <tbody>{data.rows.map((r) => <tr key={r.player}><th>{who(r.player, game.player())}</th><td>{r.total}</td></tr>)}</tbody>
        </table>
      )}
      <Rolls />
      <Oops error={error} />
    </section>
  );
}
