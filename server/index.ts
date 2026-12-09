import http from "node:http";
import { createServer as createViteServer, type ViteDevServer } from "vite";
import { canvaApi } from "./canva.ts";
import { HOST, ORIGIN, PORT, json, readJson } from "./http.ts";
import { musicApi } from "./music.ts";
import { youtubeApi } from "./youtube.ts";
import { assistant, settingsApi } from "./settings.ts";

let vite: ViteDevServer;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", ORIGIN);
  if (!url.pathname.startsWith("/api/")) return vite.middlewares(req, res);
  try {
    // Only this app's own pages may change anything: another site open in the browser must not be able to post here.
    const origin = req.headers.origin;
    if (req.method !== "GET" && origin && origin !== ORIGIN && origin !== `http://localhost:${PORT}`) return json(res, 403, { error: "مصدر الطلب غير مسموح" });
    if (url.pathname === "/api/assistant" && req.method === "POST") return json(res, 200, await assistant(await readJson(req)));
    if (url.pathname.startsWith("/api/youtube/")) return await youtubeApi({ req, res, url });
    if (url.pathname.startsWith("/api/music/")) return await musicApi({ req, res, url });
    if (url.pathname.startsWith("/api/settings")) return await settingsApi({ req, res, url });
    if (url.pathname.startsWith("/api/canva/")) return await canvaApi({ req, res, url });
    json(res, 404, { error: "غير موجود" });
  } catch (err) {
    const e = err as { status?: number; message?: string };
    console.error("[api]", url.pathname, e.message);
    if (!res.headersSent) json(res, e.status && e.status >= 400 ? e.status : 500, { error: e.message || "خطأ غير متوقع" });
    else res.end();
  }
});

vite = await createViteServer({
  server: { middlewareMode: true, hmr: { server } },
  appType: "spa",
});

server.listen(PORT, HOST, () => {
  console.log(`\n  استوديو زيزو يعمل على: ${ORIGIN}\n`);
});
