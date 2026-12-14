import { useState } from "react";
import { Oops, useGame, useLoad, Wait, who } from "../ui/shared.tsx";

export function Leaderboard() {
  const game = useGame();
  const [season, setSeason] = useState<"current" | "all">("current");
  const { data, error } = useLoad(() => game.live!.leaderboard(season), [season], 15_000);
  return (
    <section className="sheet">
      <h2>Leaderboard</h2>
      <div className="awards">
        <button aria-pressed={season === "current"} onClick={() => setSeason("current")}>This week</button>
        <button aria-pressed={season === "all"} onClick={() => setSeason("all")}>All time</button>
      </div>
      {!data && !error && <Wait stage="Tallying the rolls" />}
      {data && !data.rows.length && <p>No points yet this time.</p>}
      {!!data?.rows.length && (
        <table>
          <thead><tr><th>Player</th><th>Relay</th><th>Rarity</th><th>Total</th></tr></thead>
          <tbody>{data.rows.map((r) => <tr key={r.player}><th>{who(r.player, game.player())}</th><td>{r.relay}</td><td>{r.rarity}</td><td>{r.total}</td></tr>)}</tbody>
        </table>
      )}
      <p><small>Counted by the relayer from on-chain events.</small></p>
      <Oops error={error} />
    </section>
  );
}
