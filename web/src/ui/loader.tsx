import { Check } from "lucide-react";

const STEPS = ["Sending", "Delivered", "Next card"] as const;

/**
 * Turns the game's progress text into plain words and one of the three steps.
 * Sending covers waiting in line, Delivered is the page reaching its destination, Next card is the following page loading.
 */
export function stageInfo(stage: string, phase?: "next"): { title: string; step: 0 | 1 | 2 } {
  const s = stage.toLowerCase();
  if (phase === "next" || /decrypt|waiting for the line|your page/.test(s)) return { title: "Getting your next card", step: 2 };
  if (/transmit|sent/.test(s)) return { title: "Delivered, almost there", step: 1 };
  if (/wallet|sign|approve|confirm/.test(s)) return { title: "Waiting for your OK", step: 0 };
  return { title: "Sending your page", step: 0 };
}

/** A fax sheet printing inside a progress ring; the steps, when there are any, light up as the move goes through. */
export function Loader({ title, step }: { title: string; step?: number }) {
  return (
    <div className="loader" role="status" aria-live="polite">
      <div className="ring">
        <svg viewBox="0 0 120 120" aria-hidden="true">
          <circle className="track" cx="60" cy="60" r="54" />
          <circle className="arc" cx="60" cy="60" r="54" pathLength="100" />
        </svg>
        <svg className="sheet-icon" viewBox="0 0 48 48" aria-hidden="true">
          <rect x="12" y="6" width="24" height="30" rx="4" className="paper" />
          <path className="line l1" d="M18 15h12" /><path className="line l2" d="M18 21h12" /><path className="line l3" d="M18 27h7" />
          <rect x="8" y="34" width="32" height="8" rx="4" className="slot" />
        </svg>
      </div>
      <p className="loader-title">{title}…</p>
      {step !== undefined && (
        <ol className="steps" aria-label="Progress">
          {STEPS.map((label, i) => (
            <li key={label} data-state={i < step ? "done" : i === step ? "now" : "todo"}>
              {i < step && <Check aria-hidden="true" />}{label}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
