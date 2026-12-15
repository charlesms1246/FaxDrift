import { DISCLAIMER } from "../config.ts";
import { Prompts } from "../ui/Prompts.tsx";

export function About() {
  return (
    <>
      <section className="tile">
        <h1>About Fax Drift</h1>
        <p>A telephone drawing game where only the next player can read your page. Words and drawing keys stay encrypted until the roll prints.</p>
        <p><strong>Limits.</strong> Who handed you a page is public. A reader can screenshot what they receive. Two different word ids can rarely spell the same word, and then a relay hit can be missed.</p>
        <p>
          <strong>Credits.</strong> Bot drawings come from the{" "}
          <a href="https://github.com/googlecreativelab/quickdraw-dataset" target="_blank" rel="noreferrer">Quick, Draw! dataset</a> by Google,
          licensed <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>. The strokes are rescaled and re-encoded.
        </p>
        <p><strong>Bots.</strong> Only if this server has a hosted model and a room's host allows it, bots in that room read drawings with it (NVIDIA Nemotron through OpenRouter). Free join and daily pools never use it. The drawing and its eight card words are sent there before the roll prints, and a free model provider may keep them. Nothing about you is sent.</p>
        <p className="legal">{DISCLAIMER}</p>
      </section>
      <Prompts />
    </>
  );
}
