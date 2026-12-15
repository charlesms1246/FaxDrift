/** The parts every screen is built from: dark rounded cards, pills and round buttons. */
import { useSlide } from "./board.tsx";
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ElementType, ReactNode } from "react";

type Tone = "red" | "steel" | "danger";

interface Common { tone?: Tone; small?: boolean }
type AsButton = Common & ButtonHTMLAttributes<HTMLButtonElement> & { href?: undefined };
type AsLink = Common & AnchorHTMLAttributes<HTMLAnchorElement> & { href: string };

/** A pill button: pink for the main action ("red"), dark for the rest ("steel"). With an `href` it is a link that looks the same. */
export function Btn(props: AsButton | AsLink) {
  const { tone = "red", small = false, className = "", ...rest } = props;
  const cls = `btn btn-${tone}${small ? " btn-small" : ""}${className ? ` ${className}` : ""}`;
  if (rest.href !== undefined) return <a className={cls} {...(rest as AnchorHTMLAttributes<HTMLAnchorElement>)} />;
  return <button className={cls} {...(rest as ButtonHTMLAttributes<HTMLButtonElement>)} />;
}

/** A round icon button: skip, send, menu. Needs a label for assistive technology. */
export function Round({ label, tone = "steel", size = "md", className = "", ...rest }: { label: string; tone?: "steel" | "pink" | "ghost"; size?: "sm" | "md" | "lg" } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button aria-label={label} title={label} className={`round round-${tone} round-${size}${className ? ` ${className}` : ""}`} {...rest} />;
}

/** A dark rounded card for lists and forms. */
export function Panel({ as: Tag = "section", className = "", children, ...rest }: { as?: ElementType; className?: string; children: ReactNode } & Record<string, unknown>) {
  return <Tag className={`tile${className ? ` ${className}` : ""}`} {...rest}>{children}</Tag>;
}

/** A small heading inside a card. */
export function Plate({ as: Tag = "h2", children, className = "" }: { as?: ElementType; children: ReactNode; className?: string }) {
  return <Tag className={`plate${className ? ` ${className}` : ""}`}>{children}</Tag>;
}

/** The countdown: a ring that empties, with the seconds in a pixel face. The text is for assistive technology. */
export function Ring({ left, total, label }: { left: number; total: number; label: string }) {
  const low = left > 0 && left <= 10;
  return (
    <div className="timer" data-low={low} role="timer" aria-label={label}>
      <svg viewBox="0 0 36 36" aria-hidden="true" focusable="false">
        <circle className="track" cx="18" cy="18" r="15.5" />
        <circle className="arc" cx="18" cy="18" r="15.5" pathLength="100" strokeDasharray="100" strokeDashoffset={100 - Math.max(0, Math.min(1, left / total)) * 100} />
      </svg>
      <span>{left}</span>
    </div>
  );
}

/** A small fax sheet, drawn for this game. */
export function FaxGlyph({ className = "" }: { className?: string }) {
  return (
    <svg className={`glyph ${className}`} viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <rect x="12" y="5" width="24" height="30" rx="4" fill="#fbf7e6" stroke="#1b1b1e" strokeWidth="2" />
      <path d="M18 14h12M18 20h12M18 26h7" stroke="#8a8f99" strokeWidth="2" strokeLinecap="round" />
      <rect x="7" y="33" width="34" height="9" rx="4.5" fill="#2a2a2f" stroke="#1b1b1e" strokeWidth="2" />
      <circle cx="14" cy="37.5" r="1.8" fill="#ff2d6f" />
    </svg>
  );
}

/** The name, small and quiet. */
export function Wordmark() {
  return (
    <a href="#/" className="wordmark" aria-label="Fax Drift, home">
      <span className="wm-text" aria-hidden="true">fax<b>drift</b></span>
    </a>
  );
}

/** The card: one sheet of fax paper that holds the drawing or the word. Only the card slides; the one before it waits behind, small and faded. */
export function Card({ children, className = "", top, overlay }: { children: ReactNode; className?: string; top?: ReactNode; overlay?: ReactNode }) {
  const slide = useSlide();
  const x = slide?.gone ? `${slide.gone * 118}%` : slide?.drag ? `${slide.drag}px` : "0px";
  return (
    <div className="card-stage">
      {slide?.ghost && <div className="card ghost" aria-hidden="true" />}
      <figure
        className={`card ${className}`} data-enter={slide?.enter ?? 0} data-leaving={!!slide?.gone} data-dragging={!!slide?.dragging}
        style={slide && (slide.gone || slide.drag) ? { transform: `translateX(${x})`, opacity: slide.gone ? 0 : 1 } : undefined}
        {...slide?.bind}
      >
        <div className="paper">{children}</div>
        {top && <div className="card-top">{top}</div>}
      </figure>
      {overlay}
    </div>
  );
}
