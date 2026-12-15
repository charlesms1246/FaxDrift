import { useEffect, useState } from "react";
import { Lock } from "lucide-react";
import { useAction, useGame } from "./shared.tsx";

/** Who is connected. Sealing is claimed only for a connected live session. */
function useLine() {
  const game = useGame();
  const [player, setPlayer] = useState(game.player());
  const { stage, run } = useAction();
  // The player changes inside the game object, so the screen asks again now and then.
  useEffect(() => {
    const timer = setInterval(() => setPlayer(game.player()), 700);
    return () => clearInterval(timer);
  }, [game]);
  const practice = game.mode === "practice";
  return {
    sealed: !!player && !practice && game.live !== null,
    connect: () => run(async (p) => setPlayer(await game.connect(p))),
    stage, canConnect: !player && !practice,
  };
}

/** The one small wallet pill in the top bar; a tiny lock appears instead once connected. */
export function ConnectButton() {
  const { canConnect, connect, stage, sealed } = useLine();
  if (canConnect) return <button type="button" className="pill-btn" onClick={connect} disabled={!!stage}>{stage ? "Connecting…" : "Connect"}</button>;
  return sealed ? <span className="lock" title="Your moves are sealed" role="img" aria-label="Sealed"><Lock aria-hidden="true" /></span> : null;
}
