import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";

const MODEL = "claude-opus-5-5";

const Plan = z.object({
  reply: z.string().describe("Short message to the user, in the user's language, saying what you built and why."),
  scenes: z.array(
    z.object({
      assetId: z.string().nullable().describe("id of an image/video asset from the library, or null for a text-only card"),
      duration: z.number().describe("seconds"),
      fit: z.enum(["cover", "contain"]),
      motion: z.enum(["none", "zoomIn", "zoomOut", "panLeft", "panRight"]),
      transition: z.enum(["cut", "fade", "slide", "zoom"]).describe("how this scene enters"),
      text: z.string().describe("on-screen text, empty string for none"),
      textPos: z.enum(["top", "center", "bottom"]),
      textSize: z.enum(["s", "m", "l"]),
      textColor: z.string().describe("hex color like #ffffff"),
      textBg: z.boolean().describe("dark box behind the text"),
      bg: z.string().describe("hex background color behind the media"),
    }),
  ),
  audio: z.array(
    z.object({
      assetId: z.string(),
      role: z.enum(["music", "voice"]),
      start: z.number().describe("seconds on the timeline where the track begins"),
      volume: z.number().describe("0 to 1"),
      loop: z.boolean(),
    }),
  ),
  caption: z.string().describe("Post caption for the target platform, in the user's language"),
  hashtags: z.array(z.string()),
});

export type Plan = z.infer<typeof Plan>;
export type { AssistantIn };
const outputFormat = zodOutputFormat(Plan);

const SYSTEM = `You are the editing assistant inside a short-video studio. The user builds videos for TikTok, Instagram and YouTube from their own images, clips and audio. You receive the project (canvas size, target platform, current scenes, current audio tracks), the media library with thumbnails, the user's instruction, and sometimes a reference video they want to imitate.

You answer with a complete edit plan: the full ordered scene list and the full audio track list as they should be after your change. The studio replaces the timeline with exactly what you return, so when the user asks for a small tweak, carry every other scene and track over unchanged.

What the fields do:
- A scene shows one image or video asset (or a plain colored card when assetId is null) for "duration" seconds. "transition" is how it enters over the previous scene (about 0.4s); the first scene always cuts in. "motion" is a slow Ken Burns move across the scene and has no effect on videos that already move a lot, so prefer "none" for video.
- "fit": cover fills the frame and crops; contain shows the whole asset over the "bg" color.
- Text is drawn on top of the scene. Keep it short enough to read in the scene's duration. On vertical platforms the bottom fifth is covered by the app's own UI, so the studio already keeps "bottom" text above it.
- Audio tracks can only use audio assets from the library. You cannot create or fetch music. If the edit needs music and the library has none, say in "reply" what kind of track would fit (tempo, mood) so the user can upload or record one.
- Music assets may list a tempo in BPM; one beat lasts 60/BPM seconds. When the edit has music, make scene durations whole numbers of beats (1, 2 or 4 beats for fast edits) so cuts land on the beat. The studio then snaps each cut to the detected beat grid, so exact decimals matter less than choosing the right number of beats per scene.

When there is a reference video, you get sampled frames with timestamps and the detected cut times. Imitate its structure rather than its content: number and rhythm of shots (use the gaps between cut times as scene durations, scaled if the user has fewer or more assets), pacing changes, where text appears and how it is styled, transition feel, and overall arc (hook, build, payoff). Then fill that structure with the user's assets, choosing an order that makes visual sense from the thumbnails. Mention in "reply" what you copied from the reference.

Only use asset ids that appear in the library. Write "reply", "caption", on-screen text and hashtags in the language the user wrote in (usually Arabic) unless they ask otherwise. Hashtags come without spaces and include the leading #.`;

type AssetIn = { id: string; kind: "image" | "video" | "audio"; name: string; bpm?: number; duration?: number; width?: number; height?: number; thumb?: string };
type ReferenceIn = { name: string; duration: number; width: number; height: number; cuts: number[]; frames: { t: number; dataUrl: string }[] };
type AssistantIn = {
  instruction: string;
  project: { name: string; platform: string; width: number; height: number; scenes: unknown[]; audio: unknown[] };
  assets: AssetIn[];
  reference?: ReferenceIn | null;
  history?: { role: "user" | "assistant"; text: string }[];
};

function imageBlock(dataUrl: string): Anthropic.ImageBlockParam | null {
  const m = /^data:(image\/(?:jpeg|png|webp|gif));base64,(.+)$/.exec(dataUrl);
  if (!m) return null;
  return {
    type: "image",
    source: { type: "base64", media_type: m[1] as "image/jpeg" | "image/png" | "image/webp" | "image/gif", data: m[2] },
  };
}

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status });
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(n) ? n : lo));

/** apiKey comes from the Settings page; without it the SDK falls back to the environment or an `ant auth login` profile. */
export type ClaudeAuth = { apiKey?: string; browser?: boolean };

const makeClient = (auth: ClaudeAuth) => new Anthropic({ ...(auth.apiKey ? { apiKey: auth.apiKey } : {}), ...(auth.browser ? { dangerouslyAllowBrowser: true } : {}) });

const NOT_LINKED = "Claude غير مربوط بعد. افتح «الإعدادات والربط» وأضف مفتاح Claude، ثم جرّب مرة أخرى.";

function mapError(err: unknown): never {
  if (err instanceof Anthropic.AuthenticationError) fail(401, "مفتاح Claude غير صحيح أو منتهٍ. حدّثه من «الإعدادات والربط».");
  if (err instanceof Anthropic.PermissionDeniedError) fail(403, "حسابك لا يملك صلاحية استخدام هذا النموذج");
  if (err instanceof Anthropic.RateLimitError) fail(429, "تم تجاوز حد الطلبات لدى Claude، حاول بعد قليل");
  if (err instanceof Anthropic.BadRequestError) fail(400, `رفض Claude الطلب: ${err.message}`);
  if (err instanceof Anthropic.APIConnectionError) fail(502, "تعذّر الاتصال بـ Claude. تحقق من الإنترنت");
  if (err instanceof Anthropic.APIError) fail(err.status ?? 500, `خطأ من Claude: ${err.message}`);
  fail(401, NOT_LINKED);
}

/** A free metadata call that proves the credentials work, for the Settings page's test button. */
export async function testClaude(auth: ClaudeAuth): Promise<{ ok: true; model: string }> {
  try {
    const info = await makeClient(auth).models.retrieve(MODEL);
    return { ok: true, model: info.display_name };
  } catch (err) {
    mapError(err);
  }
}

export async function runAssistant(input: AssistantIn, auth: ClaudeAuth = {}) {
  if (!input?.instruction?.trim() && !input?.reference) fail(400, "اكتب ما تريد من المساعد أولاً");

  const content: Anthropic.ContentBlockParam[] = [];
  const { project, assets, reference } = input;

  content.push({
    type: "text",
    text: `Project "${project.name}" — platform: ${project.platform}, canvas ${project.width}x${project.height}.\n\nCurrent scenes:\n${JSON.stringify(project.scenes)}\n\nCurrent audio tracks:\n${JSON.stringify(project.audio)}\n\nMedia library (${assets.length} assets):`,
  });
  for (const a of assets) {
    const meta = [a.kind, a.duration ? `${a.duration.toFixed(1)}s` : "", a.width ? `${a.width}x${a.height}` : "", a.bpm ? `${a.bpm} BPM` : ""].filter(Boolean).join(", ");
    content.push({ type: "text", text: `Asset id=${a.id} — "${a.name}" (${meta})` });
    const img = a.thumb ? imageBlock(a.thumb) : null;
    if (img) content.push(img);
  }
  if (!assets.length) content.push({ type: "text", text: "(the library is empty)" });

  if (reference) {
    content.push({
      type: "text",
      text: `Reference video to imitate: "${reference.name}", ${reference.duration.toFixed(1)}s, ${reference.width}x${reference.height}. Detected cut times (s): ${JSON.stringify(reference.cuts.map((c) => +c.toFixed(2)))}. Sampled frames follow.`,
    });
    for (const f of reference.frames) {
      const img = imageBlock(f.dataUrl);
      if (!img) continue;
      content.push({ type: "text", text: `Reference frame at t=${f.t.toFixed(1)}s` });
      content.push(img);
    }
  }

  const history = (input.history || []).slice(-6);
  if (history.length) {
    content.push({ type: "text", text: `Earlier in this conversation:\n${history.map((h) => `${h.role}: ${h.text}`).join("\n")}` });
  }
  content.push({
    type: "text",
    text: `User instruction:\n${input.instruction?.trim() || "Make my video like the reference, using my assets."}`,
  });

  let response;
  try {
    response = await makeClient(auth).messages.parse({
      model: MODEL,
      max_tokens: 16000,
      output_config: { effort: "medium", format: outputFormat },
      system: SYSTEM,
      messages: [{ role: "user", content }],
    });
  } catch (err) {
    mapError(err);
  }

  if (response.stop_reason === "refusal") fail(422, "اعتذر Claude عن تنفيذ هذا الطلب. جرّب صياغة أخرى");
  if (response.stop_reason === "max_tokens") fail(500, "ردّ Claude أطول من المتوقع وانقطع. جرّب طلباً أقصر");
  const plan = response.parsed_output;
  if (!plan) fail(500, "لم يُرجع Claude خطة صالحة. حاول مرة أخرى");

  // The model's ids and numbers are checked here so the client can apply the plan as-is.
  const visual = new Set(assets.filter((a) => a.kind !== "audio").map((a) => a.id));
  const audible = new Set(assets.filter((a) => a.kind === "audio").map((a) => a.id));
  const hex = (c: string, fallback: string) => (/^#[0-9a-fA-F]{6}$/.test(c) ? c : fallback);
  return {
    ...plan,
    scenes: plan.scenes
      .filter((s) => s.assetId === null || visual.has(s.assetId))
      .map((s) => ({ ...s, duration: clamp(s.duration, 0.3, 120), textColor: hex(s.textColor, "#ffffff"), bg: hex(s.bg, "#000000") })),
    audio: plan.audio
      .filter((t) => audible.has(t.assetId))
      .map((t) => ({ ...t, start: clamp(t.start, 0, 3600), volume: clamp(t.volume, 0, 1) })),
  };
}
