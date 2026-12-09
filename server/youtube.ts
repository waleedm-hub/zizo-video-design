import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { json, readJson, type Ctx } from "./http.ts";

/**
 * Audio from YouTube and SoundCloud links, through the yt-dlp program on the user's own machine.
 * Local app only, and the client sends each request only after the user has ticked the responsibility statement.
 */
const HOSTS = /(^|\.)(youtube\.com|youtu\.be|soundcloud\.com)$/;
const CANDIDATES = ["yt-dlp", "/opt/homebrew/bin/yt-dlp", "/usr/local/bin/yt-dlp"];
let bin: string | null = null;

function run(file: string, args: string[], timeout: number): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile(file, args, { timeout, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => (err ? reject(new Error(stderr.trim().split("\n").pop() || err.message)) : resolve(stdout))),
  );
}

async function findBin(): Promise<string | null> {
  if (bin) return bin;
  for (const c of CANDIDATES) {
    try {
      await run(c, ["--version"], 15_000);
      return (bin = c);
    } catch {
      /* try the next location */
    }
  }
  return null;
}

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status });
}

export async function youtubeApi({ req, res, url }: Ctx) {
  const route = url.pathname.replace("/api/youtube/", "");
  const ytdlp = await findBin();
  if (route === "status") return json(res, 200, { installed: Boolean(ytdlp) });
  if (!ytdlp) fail(400, "أداة التنزيل yt-dlp غير مثبّتة على هذا الجهاز");
  if (req.method !== "POST") return json(res, 404, { error: "غير موجود" });
  const body = await readJson(req);

  if (route === "search") {
    const q = String(body.q || "").trim().slice(0, 120);
    if (!q) fail(400, "اكتب كلمات البحث");
    const out = await run(ytdlp, ["--flat-playlist", "-J", "--no-warnings", "--", `ytsearch12:${q}`], 40_000).catch((e) => fail(502, `تعذّر البحث في يوتيوب: ${e.message}`));
    const entries = (JSON.parse(out).entries || []) as any[];
    return json(res, 200, {
      items: entries
        .filter((e) => e?.id && e.duration)
        .map((e) => ({ id: e.id, title: e.title || "بدون عنوان", channel: e.channel || e.uploader || "", seconds: e.duration, url: `https://www.youtube.com/watch?v=${e.id}` })),
    });
  }

  if (route === "audio") {
    let target: URL;
    try {
      target = new URL(String(body.url || "").trim());
    } catch {
      fail(400, "الرابط غير صالح");
    }
    if (target.protocol !== "https:" || !HOSTS.test(target.hostname)) fail(400, "يُقبل رابط يوتيوب أو ساوندكلاود فقط");
    if (body.acknowledged !== true) fail(400, "يلزم إقرار المسؤولية قبل التنزيل");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zizo-audio-"));
    try {
      // Native audio stream (m4a where offered), so no ffmpeg is needed; long videos and playlists are refused.
      const out = await run(
        ytdlp,
        ["-f", "bestaudio[ext=m4a]/bestaudio", "--no-playlist", "--match-filter", "duration < 1800", "--max-filesize", "100m", "-o", path.join(dir, "audio.%(ext)s"), "--print-json", "--no-warnings", "--", target.toString()],
        180_000,
      ).catch((e) => fail(502, `تعذّر تنزيل الصوت: ${e.message}`));
      const file = fs.readdirSync(dir).find((f) => f.startsWith("audio.") && !f.endsWith(".part"));
      if (!file) fail(502, "لم يُنزَّل الصوت. قد يكون المقطع أطول من 30 دقيقة أو غير متاح.");
      const info = JSON.parse(out.trim().split("\n").pop() || "{}");
      const meta = { title: info.title || "صوت", channel: info.channel || info.uploader || "", url: info.webpage_url || target.toString() };
      const data = fs.readFileSync(path.join(dir, file));
      res.writeHead(200, {
        "Content-Type": file.endsWith(".m4a") || file.endsWith(".mp4") ? "audio/mp4" : file.endsWith(".webm") ? "audio/webm" : "audio/mpeg",
        "X-Track-Meta": encodeURIComponent(JSON.stringify(meta)),
      });
      return res.end(data);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  json(res, 404, { error: "غير موجود" });
}
