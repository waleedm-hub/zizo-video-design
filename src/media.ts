import { detectBeats } from "./beats.ts";
import { getAudio } from "./engine.ts";
import { uid, type Asset, type AssetKind, type Rights } from "./types.ts";

const THUMB = 320;

function toThumb(src: CanvasImageSource, w: number, h: number, max = THUMB): string {
  const s = Math.min(1, max / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * s));
  c.height = Math.max(1, Math.round(h * s));
  c.getContext("2d")!.drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.72);
}

export function loadVideo(url: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const v = document.createElement("video");
    v.preload = "auto";
    v.playsInline = true;
    v.src = url;
    v.onloadeddata = () => resolve(v);
    v.onerror = () => reject(new Error("تعذّر فتح ملف الفيديو"));
  });
}

export function seekTo(v: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      v.removeEventListener("seeked", done);
      resolve();
    };
    v.addEventListener("seeked", done);
    v.currentTime = t;
    setTimeout(done, 1500);
  });
}

export function kindOf(type: string): AssetKind | null {
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  return null;
}

export async function makeAsset(projectId: string, blob: Blob, name: string, source: Asset["source"], forceKind?: AssetKind, rights?: Rights): Promise<Asset> {
  const kind = forceKind ?? kindOf(blob.type);
  if (!kind) throw new Error(`نوع الملف غير مدعوم: ${name}`);
  const asset: Asset = { id: uid(), projectId, kind, name, blob, source, createdAt: Date.now() };
  if (kind === "audio") {
    if (!rights) throw new Error(`لا يمكن إضافة «${name}» دون إقرار حقوق الاستخدام`);
    asset.rights = rights;
  }
  if (kind === "image") {
    const bmp = await createImageBitmap(blob);
    asset.width = bmp.width;
    asset.height = bmp.height;
    asset.thumb = toThumb(bmp, bmp.width, bmp.height);
    bmp.close();
  } else if (kind === "video") {
    const url = URL.createObjectURL(blob);
    try {
      const v = await loadVideo(url);
      asset.duration = Number.isFinite(v.duration) ? v.duration : 5;
      asset.width = v.videoWidth;
      asset.height = v.videoHeight;
      await seekTo(v, Math.min(0.2, asset.duration / 2));
      asset.thumb = toThumb(v, v.videoWidth, v.videoHeight);
    } finally {
      URL.revokeObjectURL(url);
    }
  } else {
    // Recorded webm reports an infinite duration on the element, so decode to measure it.
    const buf = await getAudio().ctx.decodeAudioData(await blob.arrayBuffer());
    asset.duration = buf.duration;
    if (source !== "record") Object.assign(asset, detectBeats(buf) ?? {});
  }
  return asset;
}

export type Reference = {
  name: string;
  duration: number;
  width: number;
  height: number;
  cuts: number[];
  frames: { t: number; dataUrl: string }[];
};

/** Samples a reference clip in the browser: where its cuts fall, and a handful of frames for Claude to look at. */
export async function analyzeReference(file: File, onProgress: (p: number) => void): Promise<Reference> {
  const url = URL.createObjectURL(file);
  try {
    const v = await loadVideo(url);
    v.muted = true;
    const duration = Number.isFinite(v.duration) ? v.duration : 0;
    if (!duration) throw new Error("تعذّر قراءة مدة المقطع المرجعي");

    const N = 24;
    const c = document.createElement("canvas");
    c.width = c.height = N;
    const g = c.getContext("2d", { willReadFrequently: true })!;
    const step = Math.max(0.15, duration / 160);
    // Pass 1: colour difference between consecutive samples.
    const times: number[] = [];
    const diffs: number[] = [];
    let prev: Uint8ClampedArray | null = null;
    for (let t = 0; t < duration; t += step) {
      await seekTo(v, t);
      g.drawImage(v, 0, 0, N, N);
      const d = g.getImageData(0, 0, N, N).data;
      if (prev) {
        let diff = 0;
        for (let i = 0; i < d.length; i += 4) diff += Math.abs(d[i] - prev[i]) + Math.abs(d[i + 1] - prev[i + 1]) + Math.abs(d[i + 2] - prev[i + 2]);
        times.push(t);
        diffs.push(diff / (N * N * 3 * 255));
      }
      prev = d;
      onProgress(Math.min(0.9, (t / duration) * 0.9));
    }
    // Pass 2: a cut is a jump well above this clip's own typical frame-to-frame change,
    // so busy handheld footage and static slideshows both get a sensible threshold.
    const median = [...diffs].sort((x, y) => x - y)[Math.floor(diffs.length / 2)] ?? 0;
    const threshold = Math.max(0.045, median * 4);
    const cuts: number[] = [];
    diffs.forEach((diff, i) => {
      const last = cuts.length ? cuts[cuts.length - 1] : 0;
      if (diff > threshold && times[i] - last >= 0.3) cuts.push(times[i]);
    });

    // One frame from the middle of each shot, thinned to at most 12.
    const bounds = [0, ...cuts, duration];
    let mids = bounds.slice(0, -1).map((b, i) => (b + bounds[i + 1]) / 2);
    if (mids.length < 4) mids = Array.from({ length: 6 }, (_, i) => ((i + 0.5) / 6) * duration);
    if (mids.length > 12) mids = Array.from({ length: 12 }, (_, i) => mids[Math.floor((i * mids.length) / 12)]);
    const frames: Reference["frames"] = [];
    for (const t of mids) {
      await seekTo(v, t);
      frames.push({ t, dataUrl: toThumb(v, v.videoWidth, v.videoHeight, 512) });
    }
    onProgress(1);
    return { name: file.name, duration, width: v.videoWidth, height: v.videoHeight, cuts, frames };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function download(blob: Blob, filename: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
}
