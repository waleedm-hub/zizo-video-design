import fs from "node:fs";
import { runAssistant, testClaude } from "../shared/assistant.ts";
import { canvaStatus } from "./canva.ts";
import { json, readJson, type Ctx } from "./http.ts";

/** Keys entered on the Settings page. They live in this file on the user's machine and are never sent back to the browser. */
const FILE = ".zizo-settings.json";
type Settings = { anthropicKey?: string; canvaClientId?: string; canvaClientSecret?: string };

let settings: Settings = {};
try {
  settings = JSON.parse(fs.readFileSync(FILE, "utf8"));
} catch {
  /* nothing saved yet */
}

export const anthropicKey = () => settings.anthropicKey || undefined;
export const canvaCreds = () => ({
  id: settings.canvaClientId || process.env.CANVA_CLIENT_ID || "",
  secret: settings.canvaClientSecret || process.env.CANVA_CLIENT_SECRET || "",
});

function status() {
  const key = settings.anthropicKey;
  return {
    claude: key
      ? { source: "saved", hint: `••••${key.slice(-4)}` }
      : { source: process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN ? "env" : "none", hint: "" },
    canva: { ...canvaStatus(), clientId: canvaCreds().id },
  };
}

export const assistant = (input: Parameters<typeof runAssistant>[0]) => runAssistant(input, { apiKey: anthropicKey() });

export async function settingsApi({ req, res, url }: Ctx) {
  if (url.pathname === "/api/settings" && req.method === "GET") return json(res, 200, status());
  if (url.pathname === "/api/settings" && req.method === "POST") {
    const body = await readJson(req);
    for (const k of ["anthropicKey", "canvaClientId", "canvaClientSecret"] as const) {
      if (typeof body[k] !== "string") continue;
      const v = body[k].trim();
      if (v) settings[k] = v;
      else delete settings[k];
    }
    fs.writeFileSync(FILE, JSON.stringify(settings), { mode: 0o600 });
    return json(res, 200, status());
  }
  if (url.pathname === "/api/settings/test-claude" && req.method === "POST") return json(res, 200, await testClaude({ apiKey: anthropicKey() }));
  json(res, 404, { error: "غير موجود" });
}
