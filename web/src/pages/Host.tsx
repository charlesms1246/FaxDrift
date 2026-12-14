import { Button } from "../components/ui/button.tsx";
import { useState, type FormEvent } from "react";
import { PACKS, sanitizeWord, type DictionaryFilters, type Pack } from "../../../shared/src/dictionary.ts";
import { communitySecret, MAX_CODE, normalizeCode } from "../game/community.ts";
import { encodeFilters, remember } from "../game/dictionaries.ts";
import { MODEL_CONSENT, modelFailed } from "../game/model.ts";
import { Connect, Locked, Oops, useAction, useGame, useLoad, useUnlocked, Wait } from "../ui/shared.tsx";

export const roomLink = (roomId: string, filters: string, secret: string) =>
  `#/room/${roomId}?d=${encodeURIComponent(filters)}&s=${secret}`;

const newSecret = () =>
  "0x" + [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");

function Form({ preset, code: given }: { preset: string; code: string }) {
  const trial = preset === "trial";
  const canTeam = useUnlocked("teamRelay");
  const [teams, setTeams] = useState(preset === "teams");
  const game = useGame();
  const { stage, error, run } = useAction();
  const [seats, setSeats] = useState(4);
  const [drawSecs, setDraw] = useState(trial ? 45 : 90);
  const [readSecs, setRead] = useState(45);
  const [bots, setBots] = useState(true);
  const [isPrivate, setPrivate] = useState(false);
  const [level, setLevel] = useState<1 | 2>(2);
  const [packs, setPacks] = useState<Pack[]>([...PACKS]);
  const [custom, setCustom] = useState("");
  const [staked, setStaked] = useState(false);
  const [stake, setStake] = useState("1");
  const canStake = useUnlocked("staked");
  const canCommunity = useUnlocked("community");
  const canLossy = useUnlocked("lossyFax");
  const [lossy, setLossy] = useState(false);
  const [code, setCode] = useState(given);
  const community = canCommunity && code.trim() ? normalizeCode(code) : null;
  const badCode = canCommunity && !!code.trim() && !community;
  const closed = isPrivate || !!community;
  const botsOn = bots && !closed && !staked;
  // Room 0 never exists; asking about it only tells whether this server has a model at all.
  const model = useLoad(async () => (game.live ? (await game.live.modelBots("0")).available : false), []);
  const [readers, setReaders] = useState(false);

  const create = (e: FormEvent) => {
    e.preventDefault();
    void run(async (progress) => {
      const filters: DictionaryFilters = { packs, level, custom: custom.split(",").map(sanitizeWord).filter(Boolean) };
      const { hash } = remember(filters);
      const inviteSecret = community ? communitySecret(community) : isPrivate ? newSecret() : "";
      const settings = { seats, drawSecs, readSecs, botsAllowed: botsOn, teams: teams && canTeam && !staked, dictHash: hash, inviteSecret, lossy: lossy && canLossy };
      const id = staked && !teams && game.live
        ? await game.live.createStakedRoom(settings, BigInt(Math.round(Number(stake) * 1_000_000)), progress)
        : await game.createRoom(settings, progress);
      if (readers && botsOn && model.data && game.live) {
        progress("Letting the bots use the model");
        // The room already exists, so a refusal is reported there instead of losing it.
        await game.live.allowModelBots(id).catch(() => modelFailed.add(id));
      }
      location.hash = roomLink(id, encodeFilters(filters), inviteSecret);
    });
  };

  if (stage) return <Wait stage={stage} />;
  return (
    <form className="sheet host" onSubmit={create}>
      <h2>{trial ? "Host a Time Trial" : "Host a room"}</h2>
      {trial && <p>Short rounds: 45 seconds to draw and to read.</p>}
      {canTeam && <label className="check"><input type="checkbox" checked={teams} onChange={(e) => { setTeams(e.target.checked); if (e.target.checked) { setStaked(false); setSeats((n) => Math.max(4, n - (n % 4))); } }} />Team relay: two teams, one hidden prompt</label>}
      <label>Seats <output>{seats}</output>
        <input type="range" min={4} max={12} step={teams ? 4 : 1} value={seats} onChange={(e) => setSeats(+e.target.value)} />
      </label>
      <label>Seconds to draw
        <input type="number" min={30} max={86400} required value={drawSecs} onChange={(e) => setDraw(+e.target.value)} />
      </label>
      <label>Seconds to read
        <input type="number" min={45} max={86400} required value={readSecs} onChange={(e) => setRead(+e.target.value)} />
      </label>
      <label className="check"><input type="checkbox" checked={bots && !closed && !staked} disabled={closed || staked} onChange={(e) => setBots(e.target.checked)} />Bots fill empty seats</label>
      {botsOn && model.data && <label className="check"><input type="checkbox" checked={readers} onChange={(e) => setReaders(e.target.checked)} />{MODEL_CONSENT}</label>}
      {canLossy && <label className="check"><input type="checkbox" checked={lossy} onChange={(e) => setLossy(e.target.checked)} />Lossy Fax (experimental): drawings arrive blurred</label>}
      <label className="check"><input type="checkbox" checked={closed} disabled={!!community} onChange={(e) => setPrivate(e.target.checked)} />Invite only (no bots)</label>
      <Locked feature="community" title="Community code" open={
        <label>Community code (optional)
          <input value={code} maxLength={MAX_CODE} onChange={(e) => setCode(e.target.value)} />
          <small>{badCode ? "Use 6 or more letters, digits or hyphens." : "Anyone who knows the code can join its rooms and see their history."}</small>
        </label>
      }>
        Host under a shared code.
      </Locked>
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
      <Button disabled={badCode}>Create room</Button>
      <Oops error={error} />
      <Locked feature="paidRooms" title="More than 5 rooms a day"
        open={<p>Five rooms per UTC day are free. After that your wallet pays the host fee in cUSDT before the room opens.</p>}>
        Pay for extra rooms in cUSDT.
      </Locked>
      <Locked feature="staked" title="Staked room" open={canStake && !teams && (
        <fieldset className="stake">
          <legend>Staked room</legend>
          <label className="check"><input type="checkbox" checked={staked} onChange={(e) => setStaked(e.target.checked)} />Every seat stakes cUSDT (no bots)</label>
          {staked && (
            <>
              <label>Stake per seat<input type="number" min="0.01" max="1000000" step="0.01" required value={stake} onChange={(e) => setStake(e.target.value)} /></label>
              <p className="warn">The highest relay score takes the pot; ties split it. Nothing stops one person holding several seats or players colluding. Only play with people you trust.</p>
            </>
          )}
        </fieldset>
      )}>
        Every seat stakes cUSDT; the best relay score takes the pot.
      </Locked>
      <Locked feature="drawingProof" title="Proven drawings">Reject malformed pages with a zero-knowledge proof.</Locked>
    </form>
  );
}

export const Host = ({ preset, code }: { preset: string; code: string }) => (
  <>
    <Connect cover={{ title: "Host a room", text: "Set the seats, the clock and the word packs, then send friends the invite link. Every player starts a chain." }}><Form key={`${preset}:${code}`} preset={preset} code={code} /></Connect>
    <a className="row-link" href="#/events"><strong>Events</strong><span>Daily Roll, team relay, Time Trial and more</span></a>
    <a className="row-link" href="#/community"><strong>Community rooms</strong><span>Share a code; its rooms keep their history</span></a>
  </>
);
