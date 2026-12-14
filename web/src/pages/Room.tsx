import { useEffect, useState } from "react";
import { decodeFilters, remember } from "../game/dictionaries.ts";
import { TurnView } from "../ui/TurnView.tsx";
import { Connect, Oops, useAction, useGame, useLoad, Wait, who } from "../ui/shared.tsx";

const POLL_MS = 3000;

function Lobby({ id, secret }: { id: string; secret: string }) {
  const game = useGame();
  const { stage, error, run } = useAction();
  const state = useLoad(async () => {
    const room = await game.room(id);
    const turn = room.mySeat !== null && room.started && !room.finished ? await game.roomTurn(id) : null;
    return { room, turn };
  }, [id], POLL_MS);
  const [copied, setCopied] = useState(false);
  const [, setNow] = useState(0);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);

  if (!state.data) return state.error ? <Oops error={state.error} /> : <Wait stage="Finding the room" />;
  const { room, turn } = state.data;
  const me = game.player();
  if (stage) return <Wait stage={stage} />;

  return (
    <>
      <div className="seats">
        <h2>Room {id} · {room.finished ? "printed" : room.started ? `round ${room.round + 1} of ${room.seats}` : `${room.taken.length} of ${room.seats} seats`}</h2>
        <ol>{Array.from({ length: room.seats }, (_, i) => <li key={i} data-taken={!!room.taken[i]}>{room.taken[i] ? who(room.taken[i]!, me) : "empty"}</li>)}</ol>
      </div>
      {room.mySeat === null && !room.started && (
        <button className="primary" onClick={() => run(async (p) => { await game.joinRoom(id, secret, p); state.reload(); })}>Take a seat</button>
      )}
      {!room.started && (
        <button className="ghost" onClick={() => navigator.clipboard.writeText(location.href).then(() => setCopied(true))}>
          {copied ? "Invite copied" : "Copy invite link"}
        </button>
      )}
      {turn && <TurnView key={`${turn.chainId}:${turn.step}`} turn={turn} onDone={state.reload} />}
      {room.started && !room.finished && !turn && (
        <>
          <Wait stage="Your page is in the pipe. Waiting for the others" />
          {Date.now() > room.deadline && (
            <button onClick={() => run(async () => { await game.advance(id); state.reload(); })}>Deadline passed: move on</button>
          )}
        </>
      )}
      {room.finished && (
        <div className="center">
          <p>The roll has printed.</p>
          {room.chainIds.map((c, i) => <a key={c} className="button" href={`#/roll/${c}`}>Chain {i + 1}</a>)}
        </div>
      )}
      <Oops error={error} />
    </>
  );
}

export function RoomPage({ id, params }: { id: string; params: URLSearchParams }) {
  const list = params.get("d");
  const filters = list ? decodeFilters(list) : null;
  // The hash in the room must match what this builds, so a tampered list is simply not used.
  if (filters) try { remember(filters); } catch { /* too few words: treated as unknown */ }
  const secret = /^0x[0-9a-f]{64}$/.test(params.get("s") ?? "") ? params.get("s")! : "";
  return <Connect><Lobby id={id} secret={secret} /></Connect>;
}
