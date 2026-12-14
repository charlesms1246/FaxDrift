import { useEffect, useRef, useState } from "react";
import { paintCode } from "../game/lossy.ts";

export function LossyView({ code, label }: { code: bigint[]; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (ref.current) paintCode(ref.current, code).catch(() => setFailed(true));
  }, [code]);
  return (
    <figure className="drawing">
      <canvas ref={ref} role="img" aria-label={label} />
      {failed && <figcaption>The picture could not be rebuilt. Reload to try again.</figcaption>}
    </figure>
  );
}
