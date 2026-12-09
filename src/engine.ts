import { AudioBufferSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output, Quality, getFirstEncodableAudioCodec, getFirstEncodableVideoCodec } from "mediabunny";
import { totalDuration, type Asset, type Project, type Scene } from "./types.ts";

type AudioRig = { ctx: AudioContext; master: GainNode; streamDest: MediaStreamAudioDestinationNode };
let rig: AudioRig | null = null;

/** One AudioContext for preview and export, so what you hear is what gets recorded. */
export function getAudio(): AudioRig {
  if (!rig) {
    const ctx = new AudioContext();
    const master = ctx.createGain();
    const streamDest = ctx.createMediaStreamDestination();
    master.connect(ctx.destination);
    master.connect(streamDest);
    rig = { ctx, master, streamDest };
  }
  return rig;
}

type Res =
  | { kind: "image"; img: ImageBitmap }
  | { kind: "video"; el: HTMLVideoElement; gain: GainNode }
  | { kind: "audio"; buf: AudioBuffer };

const cache = new Map<string, Promise<Res>>();
const ready = new Map<string, Res>();
let onVideoFrame: (() => void) | null = null;

async function build(a: Asset): Promise<Res> {
  if (a.kind === "image") return { kind: "image", img: await createImageBitmap(a.blob) };
  if (a.kind === "audio") return { kind: "audio", buf: await getAudio().ctx.decodeAudioData(await a.blob.arrayBuffer()) };
  const el = document.createElement("video");
  el.preload = "auto";
  el.playsInline = true;
  el.src = URL.createObjectURL(a.blob);
  await new Promise<void>((resolve, reject) => {
    el.onloadeddata = () => resolve();
    el.onerror = () => reject(new Error(`تعذّر فتح ${a.name}`));
  });
  el.addEventListener("seeked", () => onVideoFrame?.());
  const { ctx, master } = getAudio();
  const gain = ctx.createGain();
  ctx.createMediaElementSource(el).connect(gain).connect(master);
  return { kind: "video", el, gain };
}

function ensure(a: Asset): Promise<Res> {
  let p = cache.get(a.id);
  if (!p) {
    p = build(a).then((r) => (ready.set(a.id, r), r));
    p.catch(() => cache.delete(a.id));
    cache.set(a.id, p);
  }
  return p;
}

const TEXT_SCALE = { s: 0.042, m: 0.06, l: 0.085 } as const;
const FONT = `"IBM Plex Sans Arabic", "SF Arabic", "Geeza Pro", "Noto Sans Arabic", "Segoe UI", Tahoma, system-ui, sans-serif`;
const ease = (p: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, p)), 3);

function wrap(g: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const lines: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (line && g.measureText(next).width > maxW) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    lines.push(line);
  }
  return lines;
}

function drawScene(g: CanvasRenderingContext2D, W: number, H: number, sc: Scene, local: number) {
  g.fillStyle = sc.bg;
  g.fillRect(0, 0, W, H);
  const r = sc.assetId ? ready.get(sc.assetId) : undefined;
  if (r && r.kind !== "audio") {
    const src = r.kind === "image" ? r.img : r.el;
    const sw = r.kind === "image" ? r.img.width : r.el.videoWidth;
    const sh = r.kind === "image" ? r.img.height : r.el.videoHeight;
    if (sw && sh) {
      const p = Math.min(1, local / Math.max(0.01, sc.duration));
      let z = 1;
      let dx = 0;
      if (sc.motion === "zoomIn") z = 1 + 0.12 * p;
      else if (sc.motion === "zoomOut") z = 1.12 - 0.12 * p;
      else if (sc.motion === "panLeft") (z = 1.12), (dx = (0.5 - p) * 0.1 * W);
      else if (sc.motion === "panRight") (z = 1.12), (dx = (p - 0.5) * 0.1 * W);
      const s = (sc.fit === "cover" ? Math.max(W / sw, H / sh) : Math.min(W / sw, H / sh)) * z;
      g.drawImage(src, (W - sw * s) / 2 + dx, (H - sh * s) / 2, sw * s, sh * s);
    }
  }
  if (sc.text.trim()) {
    const size = Math.round(W * TEXT_SCALE[sc.textSize]);
    g.font = `700 ${size}px ${FONT}`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.direction = "rtl";
    const lines = wrap(g, sc.text.trim(), W * 0.84);
    const lh = size * 1.45;
    const blockH = lines.length * lh;
    // "bottom" stays above the strip the platforms cover with their own caption and buttons.
    const cy = sc.textPos === "top" ? H * 0.14 + blockH / 2 : sc.textPos === "center" ? H / 2 : H * 0.76 - blockH / 2;
    if (sc.textBg) {
      const bw = Math.max(...lines.map((l) => g.measureText(l).width)) + size * 1.1;
      g.fillStyle = "rgba(0,0,0,0.62)";
      g.beginPath();
      g.roundRect((W - bw) / 2, cy - blockH / 2 - size * 0.3, bw, blockH + size * 0.6, size * 0.35);
      g.fill();
    } else {
      g.shadowColor = "rgba(0,0,0,0.75)";
      g.shadowBlur = size * 0.3;
      g.shadowOffsetY = size * 0.05;
    }
    g.fillStyle = sc.textColor;
    lines.forEach((l, i) => g.fillText(l, W / 2, cy - blockH / 2 + lh * (i + 0.5)));
    g.shadowColor = "transparent";
    g.shadowBlur = 0;
    g.shadowOffsetY = 0;
  }
}

export function pickMime(): { mime: string; ext: string } {
  // WebM first: Chrome's MP4 recorder rebases the video track to its first encoded frame, which lets picture and sound drift apart.
  const options = [
    ["video/webm;codecs=vp9,opus", "webm"],
    ["video/webm", "webm"],
    ["video/mp4", "mp4"],
  ];
  for (const [mime, ext] of options) if (MediaRecorder.isTypeSupported(mime)) return { mime, ext };
  throw new Error("هذا المتصفح لا يدعم تسجيل الفيديو");
}

export class Player {
  time = 0;
  playing = false;
  onTick: ((t: number) => void) | null = null;
  onState: ((playing: boolean) => void) | null = null;
  private project: Project | null = null;
  private assets: Asset[] = [];
  private g: CanvasRenderingContext2D;
  private sources: AudioBufferSourceNode[] = [];
  private raf = 0;
  private t0 = 0;
  private c0 = 0;
  private finished: (() => void) | null = null;

  private canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.g = canvas.getContext("2d")!;
    onVideoFrame = () => !this.playing && this.draw();
    // Canvas text falls back silently until the web font is in; redraw once it arrives.
    void document.fonts.load(`700 40px "IBM Plex Sans Arabic"`, "نص").then(() => !this.playing && this.draw());
  }

  dispose() {
    this.pause();
    onVideoFrame = null;
  }

  get total() {
    return this.project ? totalDuration(this.project) : 0;
  }

  async load(project: Project, assets: Asset[]) {
    this.project = project;
    this.assets = assets;
    if (this.canvas.width !== project.width) this.canvas.width = project.width;
    if (this.canvas.height !== project.height) this.canvas.height = project.height;
    if (this.time > this.total) this.time = this.total;
    this.draw();
    const used = new Set([...project.scenes.map((s) => s.assetId), ...project.audio.map((t) => t.assetId)]);
    await Promise.allSettled(assets.filter((a) => used.has(a.id)).map(ensure));
    if (this.project === project) this.draw();
  }

  private locate(t: number) {
    const scenes = this.project!.scenes;
    let start = 0;
    for (let i = 0; i < scenes.length; i++) {
      if (t < start + scenes[i].duration || i === scenes.length - 1) return { i, local: Math.min(t - start, scenes[i].duration) };
      start += scenes[i].duration;
    }
    return null;
  }

  draw() {
    const p = this.project;
    if (!p) return;
    const { g } = this;
    const W = p.width;
    const H = p.height;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.fillStyle = "#000";
    g.fillRect(0, 0, W, H);
    const at = this.locate(this.time);
    if (!at) return;
    const sc = p.scenes[at.i];
    this.syncVideos(sc, at.local);
    const T = Math.min(0.45, sc.duration / 2);
    if (at.i > 0 && sc.transition !== "cut" && at.local < T) {
      const prev = p.scenes[at.i - 1];
      drawScene(g, W, H, prev, prev.duration);
      const k = ease(at.local / T);
      g.save();
      if (sc.transition === "fade") g.globalAlpha = k;
      else if (sc.transition === "slide") g.translate(-(1 - k) * W, 0);
      else {
        g.globalAlpha = k;
        const z = 1.25 - 0.25 * k;
        g.translate(W / 2, H / 2);
        g.scale(z, z);
        g.translate(-W / 2, -H / 2);
      }
      drawScene(g, W, H, sc, at.local);
      g.restore();
    } else drawScene(g, W, H, sc, at.local);
  }

  private syncVideos(active: Scene, local: number) {
    for (const [id, r] of ready) {
      if (r.kind !== "video") continue;
      if (id !== active.assetId) {
        if (!r.el.paused) r.el.pause();
        continue;
      }
      const dur = Number.isFinite(r.el.duration) ? r.el.duration : 0;
      const want = Math.min(active.videoStart + local, Math.max(0, dur - 0.05));
      r.gain.gain.value = active.muted ? 0 : 1;
      if (this.playing) {
        if (r.el.paused) {
          r.el.currentTime = want;
          void r.el.play().catch(() => {});
        } else if (Math.abs(r.el.currentTime - want) > 0.35) r.el.currentTime = want;
      } else {
        if (!r.el.paused) r.el.pause();
        if (Math.abs(r.el.currentTime - want) > 0.04) r.el.currentTime = want;
      }
    }
  }

  /** Queues every audio track from timeline position t, starting at context time `now`. Shared by preview and export. */
  private schedule(ctx: BaseAudioContext, dest: AudioNode, t: number, now: number): AudioBufferSourceNode[] {
    const total = this.total;
    const out: AudioBufferSourceNode[] = [];
    for (const tr of this.project!.audio) {
      const r = ready.get(tr.assetId);
      if (!r || r.kind !== "audio") continue;
      const into = Math.max(0, t - tr.start);
      if (!tr.loop && into >= r.buf.duration) continue;
      const src = ctx.createBufferSource();
      src.buffer = r.buf;
      src.loop = tr.loop;
      const gain = ctx.createGain();
      gain.gain.value = tr.volume;
      if (tr.fadeOut) {
        gain.gain.setValueAtTime(tr.volume, now + Math.max(0, total - 1.2 - t));
        gain.gain.linearRampToValueAtTime(0, now + (total - t));
      }
      src.connect(gain).connect(dest);
      src.start(now + Math.max(0, tr.start - t), into % r.buf.duration);
      src.stop(now + (total - t));
      out.push(src);
    }
    return out;
  }

  async play() {
    const p = this.project;
    if (!p || this.playing || !p.scenes.length) return;
    const { ctx, master } = getAudio();
    await ctx.resume();
    const total = this.total;
    if (this.time >= total - 0.02) this.time = 0;
    const t = this.time;
    const now = ctx.currentTime + 0.03;
    this.sources = this.schedule(ctx, master, t, now);
    this.t0 = t;
    this.c0 = now;
    this.playing = true;
    this.onState?.(true);
    const loop = () => {
      if (!this.playing) return;
      this.time = Math.max(this.t0, this.t0 + (ctx.currentTime - this.c0));
      if (this.time >= total) {
        this.time = total;
        this.pause();
        this.finished?.();
        return;
      }
      this.draw();
      this.onTick?.(this.time);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  pause() {
    cancelAnimationFrame(this.raf);
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
    }
    this.sources = [];
    const was = this.playing;
    this.playing = false;
    this.draw();
    this.onTick?.(this.time);
    if (was) this.onState?.(false);
  }

  seek(t: number) {
    const was = this.playing;
    if (was) this.pause();
    this.time = Math.min(this.total, Math.max(0, t));
    this.draw();
    this.onTick?.(this.time);
    if (was) void this.play();
  }

  snapshot(): Promise<Blob> {
    this.draw();
    return new Promise((resolve, reject) => this.canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("تعذّر حفظ الصورة"))), "image/png"));
  }

  /** The whole soundtrack rendered offline: music and voice tracks plus the sound of unmuted video scenes. */
  private async mixAudio(total: number): Promise<AudioBuffer> {
    const rate = 48000;
    const off = new OfflineAudioContext(2, Math.ceil(total * rate), rate);
    this.schedule(off, off.destination, 0, 0);
    let start = 0;
    for (const sc of this.project!.scenes) {
      const asset = this.assets.find((a) => a.id === sc.assetId);
      if (asset?.kind === "video" && !sc.muted) {
        try {
          const src = off.createBufferSource();
          src.buffer = await off.decodeAudioData(await asset.blob.arrayBuffer());
          src.connect(off.destination);
          src.start(start, Math.min(sc.videoStart, src.buffer.duration), sc.duration);
        } catch {
          /* a clip with no audio track */
        }
      }
      start += sc.duration;
    }
    return off.startRendering();
  }

  /**
   * Renders the timeline frame by frame into an MP4 (H.264 + AAC). Every frame and the soundtrack
   * carry exact timestamps, so cuts stay on the beat, and it does not depend on playback speed.
   */
  async exportVideo(onProgress: (p: number) => void, signal: AbortSignal): Promise<{ blob: Blob; ext: string }> {
    const p = this.project;
    if (!p?.scenes.length) throw new Error("أضف مشهداً واحداً على الأقل قبل التصدير");
    const quality = new Quality("high");
    const vCodec = "VideoEncoder" in window ? await getFirstEncodableVideoCodec(["avc"], { width: p.width, height: p.height, quality }) : null;
    const aCodec = "AudioEncoder" in window ? await getFirstEncodableAudioCodec(["aac"]) : null;
    if (!vCodec || !aCodec) return this.recordLive(onProgress, signal);

    this.pause();
    const FPS = 30;
    const total = this.total;
    const frames = Math.ceil(total * FPS);
    const resume = this.time;
    const soundtrack = await this.mixAudio(total);
    const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
    const video = new CanvasSource(this.canvas, { codec: vCodec, quality });
    const audio = new AudioBufferSource({ codec: aCodec, quality });
    output.addVideoTrack(video);
    output.addAudioTrack(audio);
    await output.start();
    try {
      for (let i = 0; i < frames; i++) {
        if (signal.aborted) throw new DOMException("أُلغي التصدير", "AbortError");
        this.time = i / FPS;
        await this.settleVideo();
        this.draw();
        await video.add(i / FPS, 1 / FPS, { keyFrame: i % 60 === 0 });
        if (i % 6 === 0) {
          onProgress((i / frames) * 0.95);
          this.onTick?.(this.time);
          await new Promise((r) => setTimeout(r)); // let the progress bar and the cancel button breathe
        }
      }
      await audio.add(soundtrack);
      await output.finalize();
    } catch (e) {
      await output.cancel().catch(() => {});
      throw e;
    } finally {
      this.seek(resume);
    }
    onProgress(1);
    return { blob: new Blob([output.target.buffer!], { type: "video/mp4" }), ext: "mp4" };
  }

  /** Before a frame is captured, the active video scene's element must actually be showing that frame. */
  private async settleVideo() {
    const at = this.locate(this.time);
    const sc = at && this.project!.scenes[at.i];
    const r = sc?.assetId ? ready.get(sc.assetId) : undefined;
    if (!at || !sc || r?.kind !== "video") return;
    const dur = Number.isFinite(r.el.duration) ? r.el.duration : 0;
    const want = Math.min(sc.videoStart + at.local, Math.max(0, dur - 0.05));
    if (Math.abs(r.el.currentTime - want) < 0.01) return;
    await new Promise<void>((resolve) => {
      const done = () => (r.el.removeEventListener("seeked", done), resolve());
      r.el.addEventListener("seeked", done);
      r.el.currentTime = want;
      setTimeout(done, 1000);
    });
  }

  /** Fallback for browsers without WebCodecs H.264/AAC: plays the timeline once and records it in real time. */
  private async recordLive(onProgress: (p: number) => void, signal: AbortSignal): Promise<{ blob: Blob; ext: string }> {
    const { mime, ext } = pickMime();
    const { streamDest } = getAudio();
    this.pause();
    this.seek(0);
    await new Promise((r) => setTimeout(r, 250));
    const stream = this.canvas.captureStream(30);
    streamDest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 10_000_000, audioBitsPerSecond: 192_000 });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const stopped = new Promise<void>((r) => (rec.onstop = () => r()));
    const prevTick = this.onTick;
    this.onTick = (t) => {
      prevTick?.(t);
      onProgress(t / this.total);
    };
    try {
      rec.start(500);
      await new Promise<void>((resolve) => {
        this.finished = resolve;
        signal.addEventListener("abort", () => resolve(), { once: true });
        void this.play();
      });
      this.pause();
      await new Promise((r) => setTimeout(r, 200));
    } finally {
      this.finished = null;
      this.onTick = prevTick;
      if (rec.state !== "inactive") rec.stop();
      await stopped;
      stream.getVideoTracks().forEach((t) => t.stop());
    }
    if (signal.aborted) throw new DOMException("أُلغي التصدير", "AbortError");
    return { blob: new Blob(chunks, { type: mime.split(";")[0] }), ext };
  }
}
