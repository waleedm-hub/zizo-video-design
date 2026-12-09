import { Readable } from "node:stream";
import { json, type Ctx } from "./http.ts";

/** Hosts the licensed-music search (Openverse) serves files from. Their files carry no CORS headers, so the browser downloads through here. */
const ALLOWED = /(^|\.)(jamendo\.com|freesound\.org|wikimedia\.org)$/;

export async function musicApi({ res, url }: Ctx) {
  if (url.pathname !== "/api/music/download") return json(res, 404, { error: "غير موجود" });
  let target: URL;
  try {
    target = new URL(url.searchParams.get("url") || "");
  } catch {
    return json(res, 400, { error: "رابط غير صالح" });
  }
  if (target.protocol !== "https:" || !ALLOWED.test(target.hostname)) return json(res, 400, { error: "مصدر غير مسموح" });
  const r = await fetch(target, { redirect: "follow" });
  if (!r.ok || !r.body) return json(res, 502, { error: "تعذّر تنزيل المقطوعة من المصدر" });
  res.writeHead(200, { "Content-Type": r.headers.get("content-type") || "audio/mpeg" });
  Readable.fromWeb(r.body as any).pipe(res);
}
