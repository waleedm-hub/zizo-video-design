import http from "node:http";
import { createServer as createViteServer, type ViteDevServer } from "vite";
import { runAssistant } from "./ai.ts";
import { canvaApi } from "./canva.ts";
import { HOST, ORIGIN, PORT, json, readJson } from "./http.ts";

let vite: ViteDevServer;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", ORIGIN);
  if (!url.pathname.startsWith("/api/")) return vite.middlewares(req, res);
  try {
    if (url.pathname === "/api/assistant" && req.method === "POST") {
      return json(res, 200, await runAssistant(await readJson(req)));
    }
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
