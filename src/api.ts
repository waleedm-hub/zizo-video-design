import type { Plan } from "./panels.tsx";

/** True in the hosted build, which is static files only: no local server behind it. */
export const HOSTED = import.meta.env.VITE_STATIC === "1";

const KEY = "zizo.anthropicKey";

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  if (HOSTED) throw new Error("هذه الميزة تحتاج النسخة المحلية من التطبيق.");
  const r = await fetch(path, init);
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || `خطأ ${r.status}`);
  return body as T;
}

const post = (body?: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });

export type CanvaStatus = { configured: boolean; connected: boolean; redirect: string; clientId: string };
export type Status = { claude: { source: "saved" | "env" | "none"; hint: string }; canva: CanvaStatus | null };

/** On the hosted build the visitor's own key stays in their browser and requests go straight to Anthropic. */
const hostedKey = () => {
  try {
    return localStorage.getItem(KEY) || "";
  } catch {
    return "";
  }
};

export async function getStatus(): Promise<Status> {
  if (!HOSTED) return api<Status>("/api/settings");
  const key = hostedKey();
  return { claude: key ? { source: "saved", hint: `••••${key.slice(-4)}` } : { source: "none", hint: "" }, canva: null };
}

export async function saveSettings(patch: { anthropicKey?: string; canvaClientId?: string; canvaClientSecret?: string }): Promise<Status> {
  if (!HOSTED) return api<Status>("/api/settings", post(patch));
  if (patch.anthropicKey !== undefined) {
    const v = patch.anthropicKey.trim();
    if (v) localStorage.setItem(KEY, v);
    else localStorage.removeItem(KEY);
  }
  return getStatus();
}

export async function testClaude(): Promise<{ ok: true; model: string }> {
  if (!HOSTED) return api("/api/settings/test-claude", post());
  if (!hostedKey()) throw new Error("أضف مفتاح Claude أولاً.");
  const { testClaude } = await import("../shared/assistant.ts");
  return testClaude({ apiKey: hostedKey(), browser: true });
}

export async function askAssistant(input: unknown): Promise<Plan> {
  if (!HOSTED) return api<Plan>("/api/assistant", post(input));
  if (!hostedKey()) throw new Error("Claude غير مربوط بعد. افتح «الإعدادات والربط» وأضف مفتاح Claude، ثم جرّب مرة أخرى.");
  const { runAssistant } = await import("../shared/assistant.ts");
  return runAssistant(input as Parameters<typeof runAssistant>[0], { apiKey: hostedKey(), browser: true });
}

export const canvaLogout = () => api("/api/canva/logout", post());
