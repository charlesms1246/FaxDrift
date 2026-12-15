import { Button } from "../components/ui/button.tsx";
import type { Room } from "../game/types.ts";
import { useEffect, useRef, useState } from "react";
import { decodeFilters, remember } from "../game/dictionaries.ts";
import { MODEL_NOTICE, modelFailed } from "../game/model.ts";
import { PayPanel, StakePanel } from "../ui/RoomMoney.tsx";
import { TurnView } from "../ui/TurnView.tsx";
import { Connect, Oops, useAction, useGame, useLoad, Wait, who } from "../ui/shared.tsx";

const POLL_MS = 3000;
const KEEPER_GRACE_MS = 60_000;

function Lobby({ id, secret }: { id: string; secret: string }) {
  const game = useGame();
  const { stage, error, run } = useAction();
  // Asked once: whether a room is staked and whether its bots may use the model do not change.
  const fixed = useRef<{ staked?: boolean; model?: boolean }>({});
  const state = useLoad(async () => {
    const room = await game.room(id);
    const turn = room.mySeat !== null && room.started && !room.finished ? await game.roomTurn(id, room) : null;
    const status = game.live && !room.started ? await game.live.roomStatus(id) : null;
    const known = fixed.current;
    if (game.live && known.staked === undefined) known.staked = status?.staked ?? (await game.live.roomStatus(id)).staked;
    // A failed lookup must not take the room down with it; it is simply asked again next time.
    if (game.live && known.model === undefined) known.model = await game.live.modelBots(id).then((m) => m.allowed, () => undefined);
    const staked = !!known.staked;
    const model = !!known.model && !room.finished;
    return { room, turn, status, staked, model };
  }, [id], POLL_MS, ({ room }) => room.finished && (!room.teams || !!room.teamScores?.some(Boolean)));
  const [copied, setCopied] = useState(false);
  const [, setNow] = useState(0);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);

  const retry = () => { game.askAgain?.(); state.reload(); };
  const failed = state.error && (
    <><Oops error={state.error} /><Button variant="outline" onClick={retry}>Try again</Button></>
  );
  if (!state.data) return failed || <Wait stage="Finding the room" />;
  const { room, turn, status, staked, model } = state.data;
  const me = game.player();
  if (stage) return <Wait stage={stage} />;

  return (
    <>
      <div className="seats">
        <h2>Room {id} · {room.finished ? "printed" : room.started ? room.teams ? `round ${room.round} of ${room.steps - 1}` : `round ${room.round + 1} of ${room.steps}` : `${room.taken.length} of ${room.seats} seats`}</h2>
        <ol>{Array.from({ length: room.seats }, (_, i) => <li key={i} data-taken={!!room.taken[i]}>{room.teams && <b>{i % 2 ? "B" : "A"} </b>}{room.taken[i] ? who(room.taken[i]!, me) : "empty"}</li>)}</ol>
      </div>
      {room.lossy && <p>Lossy Fax: drawings arrive blurred.</p>}
      {model && <p className="warn">{MODEL_NOTICE}</p>}
      {!model && modelFailed.has(id) && <p className="warn">The server did not accept the hosted model for this room, so its bots will not use it.</p>}
      {status && !status.active && <PayPanel id={id} status={status} host={room.creator === me} onDone={state.reload} />}
      {staked && <StakePanel id={id} secret={secret} room={room} onDone={state.reload} />}
      {!staked && status?.active !== false && room.mySeat === null && !room.started && (
        <Button onClick={() => run(async (p) => { await game.joinRoom(id, secret, p); state.reload(); })}>Take a seat</Button>
      )}
      {!room.started && (
        <Button variant="outline" size="sm" onClick={() => navigator.clipboard.writeText(location.href).then(() => setCopied(true))}>
          {copied ? "Invite copied" : "Copy invite link"}
        </Button>
      )}
      {turn && <TurnView key={`${turn.chainId}:${turn.step}`} turn={turn} onDone={state.reload} />}
      {room.started && !room.finished && !turn && (
        <>
          <Wait stage={waiting(room)} />
          {Date.now() > room.deadline && game.live && <p>Time is up. The house moves the round on by itself.</p>}
          {/* On the live line the keeper does this, so the wallet is only offered once it is clearly late. */}
          {Date.now() > room.deadline + (game.live ? KEEPER_GRACE_MS : 0) && (
            <Button variant="outline" size={game.live ? "sm" : "default"} onClick={() => run(async () => { await game.advance(id); state.reload(); })}>
              {game.live ? "Move it on yourself (you pay gas)" : "Deadline passed: move on"}
            </Button>
          )}
        </>
      )}
      {room.finished && (
        <div className="center">
          <p>The roll has printed.</p>
          {room.teamScores && <p className="received">Team A {room.teamScores[0]} : {room.teamScores[1]} Team B</p>}
          {room.teamScores && <p><small>Relay points; they appear once the chains are scored.</small></p>}
          {room.chainIds.map((c, i) => <Button key={c} variant="outline" asChild><a href={`#/roll/${c}`}>Chain {i + 1}</a></Button>)}
        </div>
      )}
      {failed}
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
  return <Connect cover={{ title: `Room ${id}`, text: "You have been invited to a chain. Draw what reaches you, read what you are shown, and see the whole roll at the end." }}><div className="room"><Lobby id={id} secret={secret} /></div></Connect>;
}

function waiting(room: Room) {
  if (room.mySeat === null) return "This room is playing. Its pages stay sealed until the print";
  const myRound = room.teams ? Math.floor(room.mySeat / 2) + 1 : null;
  if (myRound !== null && myRound > room.round) return `Your turn comes in round ${myRound}. Waiting`;
  return "Your page is in the pipe. Waiting for the others";
}
