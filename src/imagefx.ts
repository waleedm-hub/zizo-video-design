export type Style = "none" | "cartoon" | "sketch" | "bw" | "sepia" | "warm" | "cool";
export type Fx = { brightness: number; contrast: number; saturation: number; style: Style; crop: boolean };
export const DEFAULT_FX: Fx = { brightness: 1, contrast: 1, saturation: 1, style: "none", crop: false };

export const STYLES: [Style, string][] = [
  ["none", "بدون"],
  ["cartoon", "كرتوني"],
  ["sketch", "رسم بالقلم"],
  ["bw", "أبيض وأسود"],
  ["sepia", "قديم"],
  ["warm", "دافئ"],
  ["cool", "بارد"],
];

const CSS: Record<Style, string> = {
  none: "",
  cartoon: "saturate(1.25)",
  sketch: "grayscale(1)",
  bw: "grayscale(1)",
  sepia: "sepia(0.8)",
  warm: "sepia(0.25) saturate(1.2)",
  cool: "hue-rotate(-12deg) saturate(0.9) brightness(1.03)",
};

/**
 * Draws the photo with the adjustments applied. `ratio` (width/height) centre-crops to the project frame when fx.crop is on.
 * The cartoon and sketch looks are plain image processing done here in the browser: smoothed flat colours plus drawn outlines.
 */
export function renderFx(src: ImageBitmap, fx: Fx, ratio: number, maxSide: number): HTMLCanvasElement {
  let sw = src.width;
  let sh = src.height;
  if (fx.crop) {
    if (sw / sh > ratio) sw = Math.round(sh * ratio);
    else sh = Math.round(sw / ratio);
  }
  const k = Math.min(1, maxSide / Math.max(sw, sh));
  const c = document.createElement("canvas");
  c.width = Math.max(2, Math.round(sw * k));
  c.height = Math.max(2, Math.round(sh * k));
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.filter = `brightness(${fx.brightness}) contrast(${fx.contrast}) saturate(${fx.saturation}) ${CSS[fx.style]}`;
  g.drawImage(src, (src.width - sw) / 2, (src.height - sh) / 2, sw, sh, 0, 0, c.width, c.height);
  g.filter = "none";
  if (fx.style === "cartoon" || fx.style === "sketch") stylize(c, g, fx.style);
  return c;
}

function stylize(c: HTMLCanvasElement, g: CanvasRenderingContext2D, style: "cartoon" | "sketch") {
  const { width: W, height: H } = c;
  // A blurred copy gives flat colour regions and keeps texture noise out of the outlines.
  const soft = document.createElement("canvas");
  soft.width = W;
  soft.height = H;
  const sg = soft.getContext("2d", { willReadFrequently: true })!;
  sg.filter = `blur(${Math.max(1, Math.round(Math.max(W, H) / 380))}px)`;
  sg.drawImage(c, 0, 0);
  const s = sg.getImageData(0, 0, W, H).data;
  const out = g.getImageData(0, 0, W, H);
  const o = out.data;

  const lum = new Float32Array(W * H);
  for (let i = 0; i < lum.length; i++) lum[i] = s[i * 4] * 0.3 + s[i * 4 + 1] * 0.59 + s[i * 4 + 2] * 0.11;

  const levels = 6;
  const step = 255 / (levels - 1);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      let edge = 0;
      if (x > 0 && y > 0 && x < W - 1 && y < H - 1) {
        const gx = lum[i - W + 1] + 2 * lum[i + 1] + lum[i + W + 1] - lum[i - W - 1] - 2 * lum[i - 1] - lum[i + W - 1];
        const gy = lum[i + W - 1] + 2 * lum[i + W] + lum[i + W + 1] - lum[i - W - 1] - 2 * lum[i - W] - lum[i - W + 1];
        edge = Math.sqrt(gx * gx + gy * gy);
      }
      const p = i * 4;
      if (style === "sketch") {
        const v = Math.max(0, 255 - edge * 3.2);
        o[p] = o[p + 1] = o[p + 2] = v;
      } else {
        const line = Math.min(1, Math.max(0, (edge - 38) / 60));
        for (let ch = 0; ch < 3; ch++) o[p + ch] = Math.round(s[p + ch] / step) * step * (1 - line * 0.85);
      }
    }
  }
  g.putImageData(out, 0, 0);
}
