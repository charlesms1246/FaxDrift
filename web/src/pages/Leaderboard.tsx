import { Button } from "../components/ui/button.tsx";
import { useState } from "react";
import { Oops, useGame, useLoad, Wait, who, useUnlocked } from "../ui/shared.tsx";

const Rolls = () => <a className="row-link" href="#/gallery"><strong>Printed rolls</strong><span>See finished chains, page by page</span></a>;

export function Leaderboard() {
  const game = useGame();
  const unlocked = useUnlocked("leaderboard");
  if (!unlocked) return <><h1>Leaderboard</h1><p>Ranks are counted on the live line.</p><Rolls /></>;
  return <Ranks />;
}

function Ranks() {
  const game = useGame();
  const [season, setSeason] = useState<"current" | "all">("current");
  const { data, error } = useLoad(() => game.live!.leaderboard(season), [season], 15_000);
  return (
    <section className="sheet">
      <h1>Leaderboard</h1>
      <div className="awards">
        <Button variant="outline" aria-pressed={season === "current"} onClick={() => setSeason("current")}>This week</Button>
        <Button variant="outline" aria-pressed={season === "all"} onClick={() => setSeason("all")}>All time</Button>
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
      <Rolls />
      <Oops error={error} />
    </section>
  );
}
