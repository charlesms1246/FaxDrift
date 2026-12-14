import { CANVAS } from "../../../shared/src/strokes.ts";
import { paint, PAPER } from "../draw/render.ts";
import type { PrintedChain } from "../game/types.ts";

/** Draws a picture of the drift and hands it to the player as a download; nothing is uploaded. */
export async function shareCard(chain: PrintedChain, prompt: string, ending: string) {
  const card = document.createElement("canvas");
  card.width = 600;
  card.height = 760;
  const ctx = card.getContext("2d")!;
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, card.width, card.height);
  ctx.fillStyle = "#1d1b18";
  ctx.textAlign = "center";
  const line = (text: string, y: number, size = 28) => {
    ctx.font = `bold ${size}px ui-monospace, monospace`;
    ctx.fillText(text, 300, y, 560);
  };
  line("FAX DRIFT", 50, 36);
  line(prompt, 100);
  const strokes = chain.drawings.find((d) => d.strokes)?.strokes;
  if (strokes) {
    const drawing = document.createElement("canvas");
    drawing.width = drawing.height = CANVAS;
    paint(drawing.getContext("2d")!, strokes);
    ctx.drawImage(drawing, 44, 130);
  }
  line("ended as", 690, 20);
  line(ending, 730);

  const blob = await new Promise<Blob | null>((done) => card.toBlob(done, "image/png"));
  if (!blob) throw new Error("Could not make the picture");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `fax-drift-roll-${chain.id}.png`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}
