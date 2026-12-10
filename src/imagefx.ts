export type Style = "none" | "cartoon" | "sketch" | "bw" | "sepia" | "warm" | "cool";
export type Fx = {
  brightness: number;
  contrast: number;
  saturation: number;
  style: Style;
  crop: boolean;
  /** Stretch the tonal range and neutralise a colour cast. */
  auto: boolean;
  /** 0..1 */
  sharpen: number;
  /** 0..1, softens noise and skin texture. */
  smooth: number;
  /** Save at up to twice the original size. */
  upscale: boolean;
};
export const DEFAULT_FX: Fx = { brightness: 1, contrast: 1, saturation: 1, style: "none", crop: false, auto: false, sharpen: 0, smooth: 0, upscale: false };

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
  const k = Math.min(fx.upscale ? 2 : 1, maxSide / Math.max(sw, sh));
  const c = document.createElement("canvas");
  c.width = Math.max(2, Math.round(sw * k));
  c.height = Math.max(2, Math.round(sh * k));
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.filter = `brightness(${fx.brightness}) contrast(${fx.contrast}) saturate(${fx.saturation}) ${CSS[fx.style]}`;
  g.imageSmoothingQuality = "high";
  g.drawImage(src, (src.width - sw) / 2, (src.height - sh) / 2, sw, sh, 0, 0, c.width, c.height);
  g.filter = "none";
  if (fx.auto) autoLevels(c, g);
  if (fx.smooth > 0 || fx.sharpen > 0) detail(c, g, fx.smooth, fx.sharpen);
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

/** Stretches each channel between its 0.5% and 99.5% points, which also removes most of a colour cast. */
function autoLevels(c: HTMLCanvasElement, g: CanvasRenderingContext2D) {
  const img = g.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  const n = d.length / 4;
  const lut: Uint8ClampedArray[] = [];
  for (let ch = 0; ch < 3; ch++) {
    const hist = new Uint32Array(256);
    for (let i = ch; i < d.length; i += 4) hist[d[i]]++;
    const cut = n * 0.005;
    let lo = 0;
    let hi = 255;
    for (let acc = 0; lo < 255 && (acc += hist[lo]) < cut; lo++);
    for (let acc = 0; hi > 0 && (acc += hist[hi]) < cut; hi--);
    // Never stretch more than 2.5x: a nearly flat picture (fog, a plain wall) would turn into noise.
    const span = Math.max(hi - lo, 102);
    const mid = (hi + lo) / 2;
    const from = Math.max(0, Math.min(lo, mid - span / 2));
    const t = new Uint8ClampedArray(256);
    for (let v = 0; v < 256; v++) t[v] = ((v - from) / span) * 255;
    lut.push(t);
  }
  for (let i = 0; i < d.length; i += 4) {
    d[i] = lut[0][d[i]];
    d[i + 1] = lut[1][d[i + 1]];
    d[i + 2] = lut[2][d[i + 2]];
  }
  g.putImageData(img, 0, 0);
}

/** Smoothing blends in a blurred copy; sharpening is an unsharp mask (the picture plus its difference from a blurred copy). */
function detail(c: HTMLCanvasElement, g: CanvasRenderingContext2D, smooth: number, sharpen: number) {
  const { width: W, height: H } = c;
  const unit = Math.max(1, Math.max(W, H) / 900);
  const blurred = (px: number) => {
    const b = document.createElement("canvas");
    b.width = W;
    b.height = H;
    const bg = b.getContext("2d", { willReadFrequently: true })!;
    bg.filter = `blur(${px}px)`;
    bg.drawImage(c, 0, 0);
    return b;
  };
  if (smooth > 0) {
    const b = blurred(unit * 2.2);
    g.globalAlpha = Math.min(0.75, smooth * 0.75);
    g.drawImage(b, 0, 0);
    g.globalAlpha = 1;
  }
  if (sharpen > 0) {
    const b = blurred(unit * 1.1).getContext("2d")!.getImageData(0, 0, W, H).data;
    const img = g.getImageData(0, 0, W, H);
    const d = img.data;
    const amount = sharpen * 1.6;
    for (let i = 0; i < d.length; i += 4) {
      d[i] += (d[i] - b[i]) * amount;
      d[i + 1] += (d[i + 1] - b[i + 1]) * amount;
      d[i + 2] += (d[i + 2] - b[i + 2]) * amount;
    }
    g.putImageData(img, 0, 0);
  }
}

/** Lays pictures out in rows of `cols`, each cropped to fill its cell; a short last row stretches across the full width. */
export function renderCollage(
  images: ImageBitmap[],
  opt: { cols: number; gap: number; bg: string; ratio: number; width: number },
): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = opt.width;
  c.height = Math.round(opt.width / opt.ratio);
  const g = c.getContext("2d")!;
  g.imageSmoothingQuality = "high";
  g.fillStyle = opt.bg;
  g.fillRect(0, 0, c.width, c.height);
  const cols = Math.max(1, Math.min(opt.cols, images.length));
  const rows = Math.ceil(images.length / cols);
  const gap = Math.round(opt.gap * (c.width / 1080));
  const ch = (c.height - gap * (rows + 1)) / rows;
  images.forEach((img, i) => {
    const row = Math.floor(i / cols);
    const inRow = row === rows - 1 ? images.length - row * cols : cols;
    const cw = (c.width - gap * (inRow + 1)) / inRow;
    const x = gap + (i - row * cols) * (cw + gap);
    const y = gap + row * (ch + gap);
    const k = Math.max(cw / img.width, ch / img.height);
    const sw = cw / k;
    const sh = ch / k;
    g.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, x, y, cw, ch);
  });
  return c;
}

/** A face marked by hand: centre as fractions of the picture, radius as a fraction of its shorter side. */
export type FaceMark = { x: number; y: number; r: number };
const FACE_TALL = 1.3;

/**
 * Puts the face marked in `src` over the face marked in `dst`, matched in colour and feathered at the edge.
 * The result is always drawn as a cartoon or pencil sketch: this tool does not produce a realistic photo.
 */
export function renderFaceSwap(src: ImageBitmap, dst: ImageBitmap, a: FaceMark, b: FaceMark, style: "cartoon" | "sketch", maxSide: number): HTMLCanvasElement {
  const k = Math.min(1, maxSide / Math.max(dst.width, dst.height));
  const c = document.createElement("canvas");
  c.width = Math.max(2, Math.round(dst.width * k));
  c.height = Math.max(2, Math.round(dst.height * k));
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.imageSmoothingQuality = "high";
  g.drawImage(dst, 0, 0, c.width, c.height);

  const rx = Math.max(4, Math.round(b.r * Math.min(c.width, c.height)));
  const ry = Math.round(rx * FACE_TALL);
  const cx = Math.round(b.x * c.width);
  const cy = Math.round(b.y * c.height);
  const srx = a.r * Math.min(src.width, src.height);
  const sry = srx * FACE_TALL;

  const patch = document.createElement("canvas");
  patch.width = rx * 2;
  patch.height = ry * 2;
  const pg = patch.getContext("2d", { willReadFrequently: true })!;
  pg.imageSmoothingQuality = "high";
  pg.drawImage(src, a.x * src.width - srx, a.y * src.height - sry, srx * 2, sry * 2, 0, 0, patch.width, patch.height);

  // Shift the new face towards the skin tone and lighting of the one it replaces.
  const P = pg.getImageData(0, 0, patch.width, patch.height);
  const T = g.getImageData(cx - rx, cy - ry, patch.width, patch.height).data;
  const sum = [0, 0, 0, 0, 0, 0];
  let n = 0;
  for (let y = 0; y < patch.height; y++) {
    for (let x = 0; x < patch.width; x++) {
      const dx = (x - rx) / rx;
      const dy = (y - ry) / ry;
      if (dx * dx + dy * dy > 0.6) continue;
      const i = (y * patch.width + x) * 4;
      if (T[i + 3] === 0) continue;
      for (let ch = 0; ch < 3; ch++) {
        sum[ch] += P.data[i + ch];
        sum[ch + 3] += T[i + ch];
      }
      n++;
    }
  }
  if (n) {
    const shift = [0, 1, 2].map((ch) => Math.max(-60, Math.min(60, (sum[ch + 3] - sum[ch]) / n)));
    for (let i = 0; i < P.data.length; i += 4) for (let ch = 0; ch < 3; ch++) P.data[i + ch] += shift[ch];
    pg.putImageData(P, 0, 0);
  }

  // Soft oval edge.
  pg.globalCompositeOperation = "destination-in";
  pg.save();
  pg.translate(rx, ry);
  pg.scale(1, FACE_TALL);
  const fade = pg.createRadialGradient(0, 0, rx * 0.68, 0, 0, rx);
  fade.addColorStop(0, "#000");
  fade.addColorStop(1, "transparent");
  pg.fillStyle = fade;
  pg.fillRect(-rx, -rx, rx * 2, rx * 2);
  pg.restore();

  g.drawImage(patch, cx - rx, cy - ry);
  g.filter = "saturate(1.2)";
  g.drawImage(c, 0, 0);
  g.filter = "none";
  stylize(c, g, style);
  return c;
}

/** Draws a picture with the marked oval on it, for choosing where the face is. */
export function drawMark(c: HTMLCanvasElement, img: ImageBitmap, m: FaceMark, width: number) {
  c.width = width;
  c.height = Math.round((width * img.height) / img.width);
  const g = c.getContext("2d")!;
  g.drawImage(img, 0, 0, c.width, c.height);
  const rx = m.r * Math.min(c.width, c.height);
  g.beginPath();
  g.ellipse(m.x * c.width, m.y * c.height, rx, rx * FACE_TALL, 0, 0, Math.PI * 2);
  g.lineWidth = 3;
  g.strokeStyle = "#fff";
  g.stroke();
  g.lineWidth = 1.5;
  g.strokeStyle = "#7c5cff";
  g.stroke();
}
