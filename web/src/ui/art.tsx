/** Original line art, drawn here for this game. */
import type { ReactNode } from "react";

/** The fax machine, seen from the front; whatever it prints rises out of the slot above it. */
export function Machine({ children, busy = false }: { children?: ReactNode; busy?: boolean }) {
  return (
    <div className={busy ? "fax busy" : "fax"}>
      <div className="fax-paper">{children}</div>
      <svg className="fax-body" viewBox="0 0 400 120" aria-hidden="true">
        <path className="shell" d="M14 20 Q16 6 32 6 H368 Q384 6 386 20 L398 100 Q400 118 382 118 H18 Q0 118 2 100 Z" />
        <rect className="slot" x="44" y="14" width="312" height="10" rx="5" />
        <path className="handset" d="M30 74 q0 -26 26 -26 h10 q8 0 8 9 t-8 9 h-8 q-8 0 -8 8 v6 q0 8 8 8 h8 q8 0 8 9 t-8 9 h-10 q-26 0 -26 -26 Z" />
        {[0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => <rect key={`${r}${c}`} className="key" x={258 + c * 26} y={42 + r * 20} width="18" height="12" rx="4" />))}
        <rect className="screen" x="104" y="48" width="128" height="34" rx="6" />
        <circle className="lamp" cx="348" cy="50" r="6" />
        <rect className="slot" x="104" y="94" width="128" height="8" rx="4" />
      </svg>
    </div>
  );
}
