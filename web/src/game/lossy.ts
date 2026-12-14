import { INKS, PAPER } from "../draw/render.ts";

/** The autoencoder and its weights are large, so they load only where a Lossy Fax page is involved. */
export const lossyCodec = () => import("../../../shared/src/lossy.ts");

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** Paints the picture a code stands for, at the codec's own small size; CSS or drawImage scales it up. */
export async function paintCode(canvas: HTMLCanvasElement, code: bigint[]) {
  const { decodeCode, LOSSY_SIZE } = await lossyCodec();
  const ink = decodeCode(code);
  canvas.width = canvas.height = LOSSY_SIZE;
  const ctx = canvas.getContext("2d")!;
  const image = ctx.createImageData(LOSSY_SIZE, LOSSY_SIZE);
  const paper = rgb(PAPER), dark = rgb(INKS[0]!);
  for (let i = 0; i < ink.length; i++) {
    for (let c = 0; c < 3; c++) image.data[i * 4 + c] = paper[c]! + (dark[c]! - paper[c]!) * ink[i]!;
    image.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
}
