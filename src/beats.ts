import type { Asset, Project, Scene } from "./types.ts";

/**
 * Tempo and beat phase of a track, from its energy envelope: onset strength per ~11ms hop,
 * autocorrelated over 70–180 BPM, then the phase whose grid lands on the most onsets.
 */
export function detectBeats(buf: AudioBuffer): { bpm: number; beatOffset: number } | null {
  const sr = buf.sampleRate;
  const hop = Math.round(sr / 86);
  const len = Math.min(buf.length, sr * 90);
  const frames = Math.floor(len / hop) - 1;
  if (frames < 86 * 4) return null;

  const chans = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c));
  const energy = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let e = 0;
    for (const ch of chans) for (let i = f * hop, end = i + hop; i < end; i++) e += ch[i] * ch[i];
    energy[f] = Math.log1p((e / (hop * chans.length)) * 1000);
  }
  const onset = new Float32Array(frames);
  let mean = 0;
  for (let f = 1; f < frames; f++) {
    onset[f] = Math.max(0, energy[f] - energy[f - 1]);
    mean += onset[f];
  }
  mean /= frames;
  if (mean < 1e-4) return null;
  for (let f = 0; f < frames; f++) onset[f] = Math.max(0, onset[f] - mean);

  const fps = sr / hop;
  let bestLag = 0;
  let best = -1;
  for (let lag = Math.floor((fps * 60) / 180); lag <= Math.ceil((fps * 60) / 70); lag++) {
    let sum = 0;
    for (let f = lag; f < frames; f++) sum += onset[f] * onset[f - lag];
    // Mild preference for mid tempos, so 60 vs 120 vs 240 ambiguity resolves to something editable.
    const bpm = (60 * fps) / lag;
    const score = (sum / (frames - lag)) * Math.exp(-0.5 * Math.pow(Math.log2(bpm / 115) / 0.9, 2));
    if (score > best) (best = score), (bestLag = lag);
  }
  if (!bestLag) return null;

  let bestPhase = 0;
  best = -1;
  for (let ph = 0; ph < bestLag; ph++) {
    let sum = 0;
    for (let f = ph; f < frames; f += bestLag) sum += onset[f];
    if (sum > best) (best = sum), (bestPhase = ph);
  }
  return { bpm: +((60 * fps) / bestLag).toFixed(1), beatOffset: +(bestPhase / fps).toFixed(3) };
}

export type BeatGrid = { first: number; period: number; bpm: number; name: string };

/** The beat grid on the project timeline, taken from the first music track that has a detected tempo. */
export function beatGrid(project: Project, assets: Asset[]): BeatGrid | null {
  for (const t of project.audio) {
    if (t.role !== "music") continue;
    const a = assets.find((x) => x.id === t.assetId);
    if (a?.bpm) return { first: t.start + (a.beatOffset ?? 0), period: 60 / a.bpm, bpm: a.bpm, name: a.name };
  }
  return null;
}

/** Moves every cut to the nearest beat, keeping each scene at least about half a beat long. */
export function snapToBeats(scenes: Scene[], grid: BeatGrid): Scene[] {
  let prevEnd = 0;
  let ideal = 0;
  const min = Math.max(0.3, grid.period * 0.5);
  return scenes.map((s) => {
    ideal += s.duration;
    let end = grid.first + Math.round((ideal - grid.first) / grid.period) * grid.period;
    while (end < prevEnd + min) end += grid.period;
    const duration = +(end - prevEnd).toFixed(3);
    prevEnd = end;
    return { ...s, duration };
  });
}
