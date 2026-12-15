import { useEffect, useRef } from "react";

/** Slow drifting fax sheets and tractor-feed dots behind the column on wide screens. Nothing runs on phones, when the tab is hidden, or with reduced motion (one still frame). */
export function Backdrop() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d");
    const wide = matchMedia("(min-width: 900px)");
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    if (!ctx) return;
    type Sheet = { x: number; y: number; w: number; h: number; vy: number; r: number; vr: number; a: number };
    let sheets: Sheet[] = [];
    let frame = 0, last = 0, w = 0, h = 0;
    const seed = (): Sheet => { const s = 70 + Math.random() * 110; return { x: Math.random() * w, y: Math.random() * h, w: s, h: s * 1.3, vy: 4 + Math.random() * 7, r: (Math.random() - 0.5) * 0.7, vr: (Math.random() - 0.5) * 0.01, a: 0.02 + Math.random() * 0.03 }; };
    const size = () => {
      const k = 0.5; // half resolution: it is a soft background and half the pixels cost half the work
      w = canvas.width = Math.max(1, Math.round(innerWidth * k));
      h = canvas.height = Math.max(1, Math.round(innerHeight * k));
      sheets = Array.from({ length: Math.round(Math.min(14, Math.max(6, w / 90))) }, seed);
    };
    const draw = (dt: number) => {
      ctx.clearRect(0, 0, w, h);
      const glow = ctx.createRadialGradient(w * 0.5, h * 0.35, 0, w * 0.5, h * 0.35, Math.max(w, h) * 0.7);
      glow.addColorStop(0, "rgba(255,45,111,0.10)");
      glow.addColorStop(0.55, "rgba(110,70,200,0.06)");
      glow.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);
      for (const s of sheets) {
        s.y -= s.vy * dt; s.r += s.vr * dt;
        if (s.y + s.h < -20) { Object.assign(s, seed(), { y: h + s.h }); }
        ctx.save();
        ctx.translate(s.x, s.y); ctx.rotate(s.r);
        ctx.globalAlpha = s.a;
        ctx.fillStyle = "#fbf7e6";
        ctx.beginPath(); ctx.roundRect(-s.w / 2, -s.h / 2, s.w, s.h, 8); ctx.fill();
        ctx.fillStyle = "#0d0d10";
        for (let y = -s.h / 2 + 10; y < s.h / 2 - 6; y += 14) { ctx.beginPath(); ctx.arc(-s.w / 2 + 6, y, 2, 0, 7); ctx.arc(s.w / 2 - 6, y, 2, 0, 7); ctx.fill(); }
        ctx.restore();
      }
    };
    const tick = (t: number) => {
      // About 20 frames a second is plenty for something this slow.
      if (t - last > 48) { draw(Math.min(0.1, (t - last) / 1000)); last = t; }
      frame = requestAnimationFrame(tick);
    };
    const stop = () => { cancelAnimationFrame(frame); frame = 0; };
    const go = () => {
      stop();
      if (!wide.matches) { ctx.clearRect(0, 0, w, h); return; }
      size();
      draw(0);
      if (!still.matches && !document.hidden) { last = performance.now(); frame = requestAnimationFrame(tick); }
    };
    go();
    const on = ["resize"] as const;
    on.forEach((e) => addEventListener(e, go));
    document.addEventListener("visibilitychange", go);
    wide.addEventListener("change", go);
    still.addEventListener("change", go);
    return () => { stop(); on.forEach((e) => removeEventListener(e, go)); document.removeEventListener("visibilitychange", go); wide.removeEventListener("change", go); still.removeEventListener("change", go); };
  }, []);
  return <canvas ref={ref} className="backdrop" aria-hidden="true" />;
}
