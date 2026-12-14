import { Button } from "../components/ui/button.tsx";
import { useState, type FormEvent } from "react";
import { communitySecret, MAX_CODE, normalizeCode } from "../game/community.ts";
import { DEFAULT_FILTERS } from "../../../shared/src/dictionary.ts";
import { encodeFilters } from "../game/dictionaries.ts";
import { HISTORY_ROOMS } from "../game/live.ts";
import { Connect, Oops, useGame, useLoad, Wait, who } from "../ui/shared.tsx";
import { roomLink } from "./Host.tsx";

function History({ code }: { code: string }) {
  const game = useGame();
  const secret = communitySecret(code);
  const { data, error } = useLoad(() => game.live!.communityRooms(secret), [code], 15_000);
  if (!data) return error ? <Oops error={error} /> : <Wait stage="Looking up the rooms" />;
  return (
    <>
      <p><a href={`#/host?code=${code}`}>Host a new room under this code</a></p>
      {!data.length && <p>No rooms yet.</p>}
      <ul className="rolls">
        {data.map((room) => (
          <li key={room.id}>
            <a href={roomLink(room.id, encodeFilters(DEFAULT_FILTERS), secret)}>
              <strong>Room {room.id}</strong>
              <span>{room.finished ? "printed" : `${room.joined} of ${room.seats} seats`} · hosted by {who(room.creator, game.player())}</span>
            </a>
          </li>
        ))}
      </ul>
      <p><small>Looks through the {HISTORY_ROOMS} newest rooms on the chain.</small></p>
      <Oops error={error} />
    </>
  );
}

export function Community({ code }: { code: string }) {
  const [input, setInput] = useState(code);
  const current = normalizeCode(code);
  const open = (e: FormEvent) => {
    e.preventDefault();
    const next = normalizeCode(input);
    if (next) location.hash = `#/community?code=${next}`;
  };
  return (
    <section className="sheet">
      <h1>Community rooms</h1>
      <form className="panel" onSubmit={open}>
        <label>Community code<input value={input} maxLength={MAX_CODE} onChange={(e) => setInput(e.target.value)} /></label>
        <Button variant="outline" disabled={!normalizeCode(input)}>Open</Button>
      </form>
      <p><small>Six or more letters, digits or hyphens. Anyone who knows or guesses it can join.</small></p>
      {current && <Connect><History key={current} code={current} /></Connect>}
    </section>
  );
}
