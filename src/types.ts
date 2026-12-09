export type AssetKind = "image" | "video" | "audio";

export type Asset = {
  id: string;
  projectId: string;
  kind: AssetKind;
  name: string;
  blob: Blob;
  source: "upload" | "record" | "canva";
  createdAt: number;
  duration?: number;
  width?: number;
  height?: number;
  thumb?: string;
  bpm?: number;
  beatOffset?: number;
  rights?: Rights;
};

/** Who may use an audio file. Saved with the file; audio without it cannot be added to a project. */
export type Rights = { kind: "own" | "licensed" | "recorded" | "self"; note: string; at: number; credit?: string };
export const RIGHTS_LABEL: Record<Rights["kind"], string> = { own: "ملكي", licensed: "مرخّص", recorded: "تسجيلي", self: "على مسؤوليتي" };

export type Motion = "none" | "zoomIn" | "zoomOut" | "panLeft" | "panRight";
export type Transition = "cut" | "fade" | "slide" | "zoom";
export type TextPos = "top" | "center" | "bottom";
export type TextSize = "s" | "m" | "l";

export type Scene = {
  id: string;
  assetId: string | null;
  duration: number;
  fit: "cover" | "contain";
  motion: Motion;
  transition: Transition;
  text: string;
  textPos: TextPos;
  textSize: TextSize;
  textColor: string;
  textBg: boolean;
  bg: string;
  videoStart: number;
  muted: boolean;
};

export type AudioTrack = {
  id: string;
  assetId: string;
  role: "music" | "voice";
  start: number;
  volume: number;
  loop: boolean;
  fadeOut: boolean;
};

export type Project = {
  id: string;
  workspaceId: string;
  campaign: string;
  name: string;
  presetId: string;
  width: number;
  height: number;
  scenes: Scene[];
  audio: AudioTrack[];
  caption: string;
  hashtags: string[];
  status: "idea" | "draft" | "review" | "approved" | "scheduled" | "published";
  thumb?: string;
  createdAt: number;
  updatedAt: number;
};

export type Preset = { id: string; label: string; platform: string; width: number; height: number; ratio: string };

export const PRESETS: Preset[] = [
  { id: "tiktok", label: "تيك توك", platform: "TikTok", width: 1080, height: 1920, ratio: "9:16" },
  { id: "reels", label: "إنستقرام ريلز / ستوري", platform: "Instagram Reels", width: 1080, height: 1920, ratio: "9:16" },
  { id: "shorts", label: "يوتيوب شورتس", platform: "YouTube Shorts", width: 1080, height: 1920, ratio: "9:16" },
  { id: "igpost", label: "منشور إنستقرام", platform: "Instagram feed post", width: 1080, height: 1350, ratio: "4:5" },
  { id: "square", label: "مربع", platform: "Square post", width: 1080, height: 1080, ratio: "1:1" },
  { id: "youtube", label: "يوتيوب", platform: "YouTube", width: 1920, height: 1080, ratio: "16:9" },
];

/** Longest video each platform accepts, in seconds. */
export const MAX_SECONDS: Record<string, number> = { tiktok: 600, reels: 180, shorts: 180 };

/** Strips of a 9:16 frame that the apps cover with their own buttons and caption, as fractions of the frame. */
export const SAFE = { top: 0.11, bottom: 0.2, side: 0.14 };

export const presetOf = (id: string) => PRESETS.find((p) => p.id === id) ?? PRESETS[0];

export const STATUS_LABEL: Record<Project["status"], string> = {
  idea: "فكرة",
  draft: "مسودة",
  review: "قيد المراجعة",
  approved: "معتمد",
  scheduled: "مجدول",
  published: "منشور",
};

export const uid = () => crypto.randomUUID();

export function newScene(assetId: string | null, duration = 3, patch: Partial<Scene> = {}): Scene {
  return {
    id: uid(),
    assetId,
    duration,
    fit: "cover",
    motion: "none",
    transition: "cut",
    text: "",
    textPos: "bottom",
    textSize: "m",
    textColor: "#ffffff",
    textBg: false,
    bg: "#000000",
    videoStart: 0,
    muted: false,
    ...patch,
  };
}

export const totalDuration = (p: Project) => p.scenes.reduce((s, sc) => s + sc.duration, 0);

export const fmtTime = (t: number) => {
  const s = Math.max(0, t);
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
};
