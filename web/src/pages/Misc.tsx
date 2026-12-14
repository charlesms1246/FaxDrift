import { DISCLAIMER } from "../config.ts";
import { Prompts } from "../ui/Prompts.tsx";
import { Locked } from "../ui/shared.tsx";

export function Events() {
  return (
    <>
      <h1>Events</h1>
      <div className="events">
      <Locked feature="daily" title="Daily Roll" open={<a className="event" href="#/daily"><h3>Daily Roll</h3><p>One shared pool a day, three turns each.</p></a>}>
        One shared pool a day, three turns each.
      </Locked>
      <Locked feature="trial" title="Time Trial" open={<a className="event" href="#/host?preset=trial"><h3>Time Trial</h3><p>Host a room with 45-second rounds.</p></a>}>
        Short deadlines.
      </Locked>
      <Locked feature="streak" title="Streak" open={<a className="event" href="#/gallery"><h3>Streak</h3><p>Every print shows how many readings in a row stayed on target from the start.</p></a>}>
        How long a chain stays on target.
      </Locked>
      <Locked feature="leaderboard" title="Leaderboard" open={<a className="event" href="#/leaderboard"><h3>Leaderboard</h3><p>Weekly seasons and all-time points.</p></a>}>
        Weekly seasons and ranks.
      </Locked>
      <Locked feature="teamRelay" title="Team relay" open={<a className="event" href="#/host?preset=teams"><h3>Team relay</h3><p>Two teams race the same hidden prompt.</p></a>}>
        Two teams, one prompt.
      </Locked>
      <Locked feature="community" title="Community rooms" open={<a className="event" href="#/community"><h3>Community rooms</h3><p>Share a code; its rooms keep their history.</p></a>}>
        Share a code; its rooms keep their history.
      </Locked>
      <Locked feature="oddOneOut" title="Odd One Out" open={<a className="event" href="#/odd"><h3>Odd One Out</h3><p>One drawing, many readers: pick what the others will not.</p></a>}>
        One drawing, many readers.
      </Locked>
      <Locked feature="lossyFax" title="Lossy Fax" open={<a className="event" href="#/host"><h3>Lossy Fax</h3><p>Experimental: drawings squeezed through a tiny learned code. Switch it on when you host.</p></a>}>
        Drawings squeezed through a tiny learned code.
      </Locked>
      <Locked feature="communityPrompts" title="Community prompts" open={<Prompts />}>Vote a prompt into tomorrow's roll.</Locked>
      <Locked feature="seasonPrizes" title="Season prizes">Weekly cUSDT rewards for the top of the board.</Locked>
      <Locked feature="badges" title="Badges">Marks for milestones and ranks.</Locked>
      <Locked feature="notifications" title="Print alerts">A nudge when your roll prints.</Locked>
      </div>
    </>
  );
}

export function About() {
  return (
    <section className="sheet">
      <h1>About Fax Drift</h1>
      <p>A telephone drawing game where only the next player can read your page. Words, cards and drawing keys are encrypted on-chain until the roll prints.</p>
      <p><strong>Limits.</strong> Who handed you a page is public. A reader can screenshot what they receive. Two different word ids can rarely spell the same word, and then a relay hit can be missed.</p>
      <p>
        <strong>Credits.</strong> Bot drawings come from the{" "}
        <a href="https://github.com/googlecreativelab/quickdraw-dataset" target="_blank" rel="noreferrer">Quick, Draw! dataset</a> by Google,
        licensed <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>. The strokes are rescaled and re-encoded.
      </p>
      <p><strong>Bots.</strong> Only if this server has a hosted model and a room's host allows it, bots in that room read drawings with it (NVIDIA Nemotron through OpenRouter). Free join and daily pools never use it. The drawing and its eight card words are sent there before the roll prints, and a free model provider may keep them. Nothing about you is sent.</p>
      <p>{DISCLAIMER}</p>
    </section>
  );
}
