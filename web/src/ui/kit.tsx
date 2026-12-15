/** The control-panel parts every screen is built from. Pure CSS and SVG, drawn for this game. */
import { useSlide } from "./board.tsx";
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ElementType, ReactNode } from "react";

type Tone = "red" | "steel" | "danger";

interface Common { tone?: Tone; small?: boolean }
type AsButton = Common & ButtonHTMLAttributes<HTMLButtonElement> & { href?: undefined };
type AsLink = Common & AnchorHTMLAttributes<HTMLAnchorElement> & { href: string };

/** A beveled steel button, or the big red one. With an `href` it is a link that looks the same. A button inside a form submits it unless `type="button"`. */
export function Btn(props: AsButton | AsLink) {
  const { tone = "red", small = false, className = "", ...rest } = props;
  const cls = `btn btn-${tone}${small ? " btn-small" : ""}${className ? ` ${className}` : ""}`;
  if (rest.href !== undefined) return <a className={cls} {...(rest as AnchorHTMLAttributes<HTMLAnchorElement>)} />;
  return <button className={cls} {...(rest as ButtonHTMLAttributes<HTMLButtonElement>)} />;
}

/** A riveted steel panel. */
export function Panel({ as: Tag = "section", className = "", children, ...rest }: { as?: ElementType; className?: string; children: ReactNode } & Record<string, unknown>) {
  return <Tag className={`unit${className ? ` ${className}` : ""}`} {...rest}>{children}</Tag>;
}

/** The teal label plate on a panel. */
export function Plate({ as: Tag = "h2", children, className = "" }: { as?: ElementType; children: ReactNode; className?: string }) {
  return <Tag className={`plate${className ? ` ${className}` : ""}`}>{children}</Tag>;
}

/** Seven-segment strokes of each digit; the unlit ones stay faintly visible, as on a real display. */
const LIT: Record<string, string> = { 0: "abcdef", 1: "bc", 2: "abdeg", 3: "abcdg", 4: "bcfg", 5: "acdfg", 6: "acdefg", 7: "abc", 8: "abcdefg", 9: "abcdfg" };
const bar = (x0: number, x1: number, y: number) => `${x0},${y} ${x0 + 2},${y - 2} ${x1 - 2},${y - 2} ${x1},${y} ${x1 - 2},${y + 2} ${x0 + 2},${y + 2}`;
const post = (x: number, y0: number, y1: number) => `${x},${y0} ${x + 2},${y0 + 2} ${x + 2},${y1 - 2} ${x},${y1} ${x - 2},${y1 - 2} ${x - 2},${y0 + 2}`;
const SHAPES: Record<string, string> = {
  a: bar(4, 20, 3), g: bar(4, 20, 21), d: bar(4, 20, 39),
  f: post(3, 4, 20), b: post(21, 4, 20), e: post(3, 22, 38), c: post(21, 22, 38),
};

/** A red seven-segment readout such as 0:40. The text is for assistive technology. */
export function Led({ text, label, low = false }: { text: string; label: string; low?: boolean }) {
  let x = 4;
  const cells = [...text].map((ch, i) => {
    if (ch === ":") {
      const at = x;
      x += 12;
      return <g key={i}><circle cx={at + 5} cy="13" r="2.6" className="led-on" /><circle cx={at + 5} cy="29" r="2.6" className="led-on" /></g>;
    }
    const at = x;
    x += 32;
    return (
      <g key={i} transform={`translate(${at} 0)`}>
        {Object.entries(SHAPES).map(([seg, points]) => <polygon key={seg} points={points} className={LIT[ch]?.includes(seg) ? "led-on" : "led-off"} />)}
      </g>
    );
  });
  return (
    <div className="led" data-low={low} role="timer" aria-label={label}>
      <svg viewBox={`0 0 ${x + 2} 42`} aria-hidden="true" focusable="false">{cells}</svg>
    </div>
  );
}

/** A small fax machine, drawn for this game. */
export function FaxGlyph({ className = "" }: { className?: string }) {
  return (
    <svg className={`glyph ${className}`} viewBox="0 0 64 52" aria-hidden="true" focusable="false">
      <path d="M18 2h26l4 4v14H14V6z" fill="#fbf6e4" stroke="#1b2430" strokeWidth="2" strokeLinejoin="round" />
      <path d="M20 8h18M20 13h22" stroke="#6b7a8c" strokeWidth="2" strokeLinecap="round" />
      <path d="M6 24h52q4 0 4 4v16q0 4-4 4H6q-4 0-4-4V28q0-4 4-4z" fill="#8a9bb0" stroke="#1b2430" strokeWidth="2.5" />
      <rect x="9" y="28" width="22" height="8" rx="2" fill="#10303a" stroke="#1b2430" strokeWidth="2" />
      <path d="M12 32h9" stroke="#35e0e6" strokeWidth="2" strokeLinecap="round" />
      {[0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => <rect key={`${r}${c}`} x={37 + c * 7} y={28 + r * 5} width="5" height="3" rx="1" fill="#1b2430" />))}
      <circle cx="12" cy="43" r="2" fill="#ff3b2f" />
      <rect x="18" y="41" width="14" height="4" rx="2" fill="#1b2430" />
      <path d="M44 44h12" stroke="#1b2430" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

/** The wordmark: italic orange letters with a dark outline. */
export function Wordmark() {
  return (
    <a href="#/" className="wordmark" aria-label="Fax Drift, home">
      <span className="wm-text" aria-hidden="true">FAX DRIFT</span>
    </a>
  );
}

/** The board: a double frame with gold corners around a sheet of tractor-feed paper. Only this slides. */
export function FaxFrame({ children, className = "" }: { children: ReactNode; className?: string }) {
  const slide = useSlide();
  const x = slide?.gone ? `${slide.gone * 118}%` : slide?.drag ? `${slide.drag}px` : "0px";
  return (
    <div className="board-stage">
      {slide?.ghost && (
        <div className="feed ghost" aria-hidden="true"><div className="frame"><div className="bezel"><div className="paper" /></div></div></div>
      )}
      <figure
        className={`feed ${className}`} data-enter={slide?.enter ?? 0} data-leaving={!!slide?.gone} data-dragging={!!slide?.dragging}
        style={slide && (slide.gone || slide.drag) ? { transform: `translateX(${x})`, opacity: slide.gone ? 0 : 1 } : undefined}
        {...slide?.bind}
      >
        <div className="frame"><div className="bezel"><div className="paper">{children}</div></div></div>
      </figure>
    </div>
  );
}
