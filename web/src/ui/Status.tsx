import { useEffect, useState } from "react";
import { Cpu, ShieldCheck, ShieldOff } from "lucide-react";
import { Btn, Plate } from "./kit.tsx";
import { Oops, useAction, useGame, who } from "./shared.tsx";

/** Who is connected and whether the line is live. Sealing is claimed only for a connected live session. */
function useLine() {
  const game = useGame();
  const [player, setPlayer] = useState(game.player());
  const { stage, error, run } = useAction();
  // The player changes inside the game object, so the screen asks again now and then.
  useEffect(() => {
    const timer = setInterval(() => setPlayer(game.player()), 700);
    return () => clearInterval(timer);
  }, [game]);
  const practice = game.mode === "practice";
  const sealed = !!player && !practice && game.live !== null;
  const connect = () => run(async (p) => setPlayer(await game.connect(p)));
  return { player, practice, sealed, connect, stage, error, canConnect: !player && !practice };
}

export function ConnectButton({ small = false }: { small?: boolean }) {
  const line = useLine();
  if (!line.canConnect) return null;
  return (
    <Btn small={small} onClick={line.connect} disabled={!!line.stage}>
      <Cpu aria-hidden="true" />{line.stage ? "Connecting" : "Connect"}
    </Btn>
  );
}

/** The small seal indicator in the phone header. */
export function FheChip() {
  const { sealed } = useLine();
  return sealed
    ? <span className="fhe on"><ShieldCheck aria-hidden="true" />FHE: ON</span>
    : <span className="fhe"><ShieldOff aria-hidden="true" />FHE: OFF</span>;
}

export function Status() {
  const { player, practice, sealed, connect, stage, error, canConnect } = useLine();
  const kind = practice ? "Practice line" : player ? "Live line" : "Practice cards";
  return (
    <aside className="unit tight status" aria-label="Status">
      <Plate>Status</Plate>
      <div className="screen readout">
        <p className="kind">{kind}</p>
        <p className="seal" data-on={sealed}>
          {sealed ? <ShieldCheck aria-hidden="true" /> : <ShieldOff aria-hidden="true" />}
          FHE seal: <b>{sealed ? "ON" : "OFF"}</b>
        </p>
        <p className="note">
          {practice ? "Bots answer; nothing leaves this tab." : player ? `Signed in as ${who(player, null)}` : "Nothing is sent or sealed yet."}
          {practice && import.meta.env.VITE_RELAYER_URL && <> <a href="./">Go live</a></>}
        </p>
      </div>
      {canConnect && (
        <Btn onClick={connect} disabled={!!stage}><Cpu aria-hidden="true" />{stage ? "Connecting" : "Connect wallet"}</Btn>
      )}
      <Oops error={error} />
    </aside>
  );
}
