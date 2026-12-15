import { Btn } from "../ui/kit.tsx";
import { useState, type FormEvent } from "react";
import { communitySecret, MAX_CODE, normalizeCode } from "../game/community.ts";
import { DEFAULT_FILTERS } from "../../../shared/src/dictionary.ts";
import { encodeFilters } from "../game/dictionaries.ts";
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
              <span>{room.finished ? "printed" : `${room.joined} of ${room.seats} seats`}</span>
            </a>
          </li>
        ))}
      </ul>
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
    <section className="tile">
      <h1>Community rooms</h1>
      <form className="col" onSubmit={open}>
        <label>Community code<input value={input} maxLength={MAX_CODE} onChange={(e) => setInput(e.target.value)} /></label>
        <Btn tone="steel" disabled={!normalizeCode(input)}>Open</Btn>
      </form>
      <p className="note">Six or more letters, digits or hyphens.</p>
      {current && <Connect><History key={current} code={current} /></Connect>}
    </section>
  );
}
