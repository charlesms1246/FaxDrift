import { createContext, useContext, useRef, useState, type PointerEvent, type ReactNode } from "react";

/** The board is the only thing that slides: a horizontal carousel with the previous board left behind, small and faded. */
export interface Slide {
  /** Pixels dragged so far. */
  drag: number;
  /** -1 or 1 while the board is leaving to that side, else 0. */
  gone: number;
  /** The side the next board arrives from. */
  enter: number;
  /** A previous board exists, so one is shown behind this one. */
  ghost: boolean;
  dragging: boolean;
  bind: { onPointerDown: (e: PointerEvent<HTMLElement>) => void; onPointerMove: (e: PointerEvent<HTMLElement>) => void; onPointerUp: (e: PointerEvent<HTMLElement>) => void; onPointerCancel: (e: PointerEvent<HTMLElement>) => void };
}

export const SlideContext = createContext<Slide | null>(null);
export const useSlide = () => useContext(SlideContext);

const THRESHOLD = 90;
/** A drag that starts on one of these is drawing or tapping, never a swipe. */
const NO_SWIPE = ".pad canvas,button,input,textarea,a,label";

/** Holds the gesture state; the board itself reads it through the context. */
export function SlideProvider({ gone, enter, ghost, onSwipe, children }: { gone: number; enter: number; ghost: boolean; onSwipe: (side: number) => void; children: ReactNode }) {
  const start = useRef<number | null>(null);
  const [drag, setDrag] = useState(0);
  const release = (e: PointerEvent<HTMLElement>) => {
    const moved = start.current === null ? 0 : e.clientX - start.current;
    start.current = null;
    setDrag(0);
    if (Math.abs(moved) > THRESHOLD) onSwipe(Math.sign(moved));
  };
  const slide: Slide = {
    drag, gone, enter, ghost, dragging: start.current !== null,
    bind: {
      onPointerDown: (e) => {
        if (gone || (e.target as HTMLElement).closest(NO_SWIPE)) return;
        start.current = e.clientX;
        e.currentTarget.setPointerCapture(e.pointerId);
      },
      onPointerMove: (e) => { if (start.current !== null) setDrag(e.clientX - start.current); },
      onPointerUp: release,
      onPointerCancel: release,
    },
  };
  return <SlideContext.Provider value={slide}>{children}</SlideContext.Provider>;
}
