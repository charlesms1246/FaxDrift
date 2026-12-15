import { Btn } from "../ui/kit.tsx";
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

/** The round's window on-chain: the player's clock plus the time a page takes to land. */
const ROUND_SECS = 90;

function Form({ preset, code: given }: { preset: string; code: string }) {
  const canTeam = useUnlocked("teamRelay");
  const [teams, setTeams] = useState(preset === "teams");
  const game = useGame();
  const { stage, error, run } = useAction();
  const [seats, setSeats] = useState(4);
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
      const settings = { seats, drawSecs: ROUND_SECS, readSecs: ROUND_SECS, botsAllowed: botsOn, teams: teams && canTeam && !staked, dictHash: hash, inviteSecret, lossy: lossy && canLossy };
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
    <form className="tile host" onSubmit={create}>
      <h1>New room</h1>
      <fieldset className="seg-set">
        <legend>Players</legend>
        <div className="seg">
          {[4, 6, 8, 12].map((n) => (
            <button key={n} type="button" aria-pressed={seats === n} onClick={() => setSeats(teams ? Math.max(4, n - (n % 4)) : n)}>{n}</button>
          ))}
        </div>
      </fieldset>
      <label className="check"><input type="checkbox" checked={bots && !closed && !staked} disabled={closed || staked} onChange={(e) => setBots(e.target.checked)} />Bots fill empty seats</label>
      <label className="check"><input type="checkbox" checked={closed} disabled={!!community} onChange={(e) => setPrivate(e.target.checked)} />Invite only</label>
      <Btn disabled={badCode}>Create room</Btn>
      <Oops error={error} />
      <details className="fold">
        <summary>More options</summary>
        <div className="col">
          {canTeam && <label className="check"><input type="checkbox" checked={teams} onChange={(e) => { setTeams(e.target.checked); if (e.target.checked) { setStaked(false); setSeats((n) => Math.max(4, n - (n % 4))); } }} />Two teams, one hidden prompt</label>}
          {botsOn && model.data && <label className="check"><input type="checkbox" checked={readers} onChange={(e) => setReaders(e.target.checked)} />{MODEL_CONSENT}</label>}
          {canLossy && <label className="check"><input type="checkbox" checked={lossy} onChange={(e) => setLossy(e.target.checked)} />Blurred drawings (experimental)</label>}
          <Locked feature="community" open={
            <label>Community code (optional)
              <input value={code} maxLength={MAX_CODE} onChange={(e) => setCode(e.target.value)} />
              <small>{badCode ? "Use 6 or more letters, digits or hyphens." : "Anyone who knows the code can join its rooms."}</small>
            </label>
          } />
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
          <label>Your own words (comma separated)
            <textarea value={custom} maxLength={8000} onChange={(e) => setCustom(e.target.value)} />
          </label>
          <Locked feature="staked" open={canStake && !teams && (
            <fieldset className="stake">
              <legend>Staked room</legend>
              <label className="check"><input type="checkbox" checked={staked} onChange={(e) => setStaked(e.target.checked)} />Every seat stakes cUSDT (no bots)</label>
              {staked && (
                <>
                  <label>Stake per seat<input type="number" min="0.01" max="1000000" step="0.01" required value={stake} onChange={(e) => setStake(e.target.value)} /></label>
                  <p className="warn">The highest relay score takes the pot; ties split it. Only play with people you trust.</p>
                </>
              )}
            </fieldset>
          )} />
        </div>
      </details>
    </form>
  );
}

export const Host = ({ preset, code }: { preset: string; code: string }) => (
  <Connect cover={{ title: "New room", text: "Connect to host a room for your friends." }}><Form key={`${preset}:${code}`} preset={preset} code={code} /></Connect>
);
