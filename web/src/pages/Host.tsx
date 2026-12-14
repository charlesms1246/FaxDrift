import { useState, type FormEvent } from "react";
import { PACKS, sanitizeWord, type DictionaryFilters, type Pack } from "../../../shared/src/dictionary.ts";
import { encodeFilters, remember } from "../game/dictionaries.ts";
import { Connect, Locked, Oops, useAction, useGame, Wait } from "../ui/shared.tsx";

export const roomLink = (roomId: string, filters: string, secret: string) =>
  `#/room/${roomId}?d=${encodeURIComponent(filters)}&s=${secret}`;

const newSecret = () =>
  "0x" + [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");

function Form() {
  const game = useGame();
  const { stage, error, run } = useAction();
  const [seats, setSeats] = useState(4);
  const [drawSecs, setDraw] = useState(90);
  const [readSecs, setRead] = useState(45);
  const [bots, setBots] = useState(true);
  const [isPrivate, setPrivate] = useState(false);
  const [level, setLevel] = useState<1 | 2>(2);
  const [packs, setPacks] = useState<Pack[]>([...PACKS]);
  const [custom, setCustom] = useState("");

  const create = (e: FormEvent) => {
    e.preventDefault();
    void run(async (progress) => {
      const filters: DictionaryFilters = { packs, level, custom: custom.split(",").map(sanitizeWord).filter(Boolean) };
      const { hash } = remember(filters);
      const inviteSecret = isPrivate ? newSecret() : "";
      const id = await game.createRoom({ seats, drawSecs, readSecs, botsAllowed: bots && !isPrivate, dictHash: hash, inviteSecret }, progress);
      location.hash = roomLink(id, encodeFilters(filters), inviteSecret);
    });
  };

  if (stage) return <Wait stage={stage} />;
  return (
    <form className="sheet" onSubmit={create}>
      <h2>Host a room</h2>
      <label>Seats <output>{seats}</output>
        <input type="range" min={4} max={12} value={seats} onChange={(e) => setSeats(+e.target.value)} />
      </label>
      <label>Seconds to draw
        <input type="number" min={30} max={86400} required value={drawSecs} onChange={(e) => setDraw(+e.target.value)} />
      </label>
      <label>Seconds to read
        <input type="number" min={20} max={86400} required value={readSecs} onChange={(e) => setRead(+e.target.value)} />
      </label>
      <label className="check"><input type="checkbox" checked={bots && !isPrivate} disabled={isPrivate} onChange={(e) => setBots(e.target.checked)} />Bots fill empty seats</label>
      <label className="check"><input type="checkbox" checked={isPrivate} onChange={(e) => setPrivate(e.target.checked)} />Invite only (no bots)</label>
      <fieldset>
        <legend>Word packs</legend>
        {PACKS.map((pack) => (
          <label key={pack} className="check">
            <input type="checkbox" checked={packs.includes(pack)}
              onChange={(e) => setPacks(e.target.checked ? PACKS.filter((p) => p === pack || packs.includes(p)) : packs.filter((p) => p !== pack))} />
            {pack}
          </label>
        ))}
        <label className="check"><input type="checkbox" checked={level === 2} onChange={(e) => setLevel(e.target.checked ? 2 : 1)} />include harder words</label>
      </fieldset>
      <label>Your own words (comma separated; letters only, travels in the invite link)
        <textarea value={custom} maxLength={8000} onChange={(e) => setCustom(e.target.value)} />
      </label>
      <button className="primary">Create room</button>
      <Oops error={error} />
      <Locked feature="paidRooms" title="More than 5 rooms a day">Pay for extra rooms at cost in cUSDT.</Locked>
      <Locked feature="staked" title="Staked room">Every seat stakes cUSDT; the best reader takes the pot.</Locked>
    </form>
  );
}

export const Host = () => <Connect><Form /></Connect>;
