import crypto from "node:crypto";
import fs from "node:fs";
import { Readable } from "node:stream";
import { json, readJson, ORIGIN, type Ctx } from "./http.ts";

const API = "https://api.canva.com/rest/v1";
const REDIRECT = `${ORIGIN}/api/canva/callback`;
const SCOPES = "design:meta:read design:content:read";
const TOKEN_FILE = ".canva-token.json";

type Tokens = { access_token: string; refresh_token: string; expires_at: number };

const creds = () => ({ id: process.env.CANVA_CLIENT_ID || "", secret: process.env.CANVA_CLIENT_SECRET || "" });
const configured = () => Boolean(creds().id && creds().secret);

let tokens: Tokens | null = null;
try {
  tokens = JSON.parse(fs.readFileSync(TOKEN_FILE, "utf8"));
} catch {
  /* not connected yet */
}
let pending: { state: string; verifier: string; returnTo: string } | null = null;

function saveTokens(t: Tokens | null) {
  tokens = t;
  if (t) fs.writeFileSync(TOKEN_FILE, JSON.stringify(t), { mode: 0o600 });
  else fs.rmSync(TOKEN_FILE, { force: true });
}

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status });
}

async function tokenRequest(params: Record<string, string>) {
  const { id, secret } = creds();
  const r = await fetch(`${API}/oauth/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(params),
  });
  const body = (await r.json()) as any;
  if (!r.ok) fail(401, `رفض Canva تسجيل الدخول: ${body.message || body.error_description || r.status}`);
  saveTokens({
    access_token: body.access_token,
    refresh_token: body.refresh_token,
    expires_at: Date.now() + (body.expires_in - 60) * 1000,
  });
}

async function canva(path: string, init: RequestInit = {}): Promise<any> {
  if (!tokens) fail(401, "اربط حساب Canva أولاً");
  if (Date.now() > tokens.expires_at) {
    try {
      await tokenRequest({ grant_type: "refresh_token", refresh_token: tokens.refresh_token });
    } catch {
      saveTokens(null);
      fail(401, "انتهت جلسة Canva، اربط الحساب من جديد");
    }
  }
  const r = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${tokens!.access_token}`, "Content-Type": "application/json", ...init.headers },
  });
  const body = (await r.json().catch(() => ({}))) as any;
  if (r.status === 401) {
    saveTokens(null);
    fail(401, "انتهت جلسة Canva، اربط الحساب من جديد");
  }
  if (!r.ok) fail(r.status, `Canva: ${body.message || r.statusText}`);
  return body;
}

export async function canvaApi({ req, res, url }: Ctx) {
  const route = url.pathname.replace("/api/canva/", "");

  if (route === "status") return json(res, 200, { configured: configured(), connected: Boolean(tokens), redirect: REDIRECT });

  if (route === "login") {
    if (!configured()) fail(400, "أضف CANVA_CLIENT_ID و CANVA_CLIENT_SECRET في ملف .env");
    const verifier = crypto.randomBytes(64).toString("base64url");
    const state = crypto.randomBytes(24).toString("base64url");
    const returnTo = url.searchParams.get("return") || "";
    pending = { state, verifier, returnTo: /^#[\w/-]*$/.test(returnTo) ? returnTo : "" };
    const auth = new URL("https://www.canva.com/api/oauth/authorize");
    auth.search = new URLSearchParams({
      code_challenge: crypto.createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "s256",
      scope: SCOPES,
      response_type: "code",
      client_id: creds().id,
      redirect_uri: REDIRECT,
      state,
    }).toString();
    res.writeHead(302, { Location: auth.toString() });
    return res.end();
  }

  if (route === "callback") {
    const code = url.searchParams.get("code");
    if (!pending || !code || url.searchParams.get("state") !== pending.state) fail(400, "طلب ربط Canva غير صالح، أعد المحاولة من التطبيق");
    const { verifier, returnTo } = pending;
    pending = null;
    await tokenRequest({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: REDIRECT });
    res.writeHead(302, { Location: `/${returnTo}` });
    return res.end();
  }

  if (route === "logout" && req.method === "POST") {
    saveTokens(null);
    return json(res, 200, { ok: true });
  }

  if (route === "designs") {
    const q = new URLSearchParams({ ownership: "any", sort_by: "modified_descending" });
    const query = url.searchParams.get("query");
    if (query) q.set("query", query);
    const body = await canva(`/designs?${q}`);
    return json(res, 200, {
      items: (body.items || []).map((d: any) => ({
        id: d.id,
        title: d.title || "بدون عنوان",
        thumb: d.thumbnail?.url || null,
        editUrl: d.urls?.edit_url || null,
        pages: d.page_count ?? 1,
      })),
    });
  }

  if (route === "export" && req.method === "POST") {
    const { designId, type, vertical } = await readJson(req);
    if (typeof designId !== "string" || !["png", "mp4"].includes(type)) fail(400, "طلب تصدير غير صالح");
    const format = type === "mp4" ? { type: "mp4", quality: vertical ? "vertical_1080p" : "horizontal_1080p" } : { type: "png" };
    let { job } = await canva("/exports", { method: "POST", body: JSON.stringify({ design_id: designId, format }) });
    for (let i = 0; job.status === "in_progress" && i < 90; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      ({ job } = await canva(`/exports/${job.id}`));
    }
    if (job.status !== "success") fail(502, `فشل تصدير التصميم من Canva${job.error?.message ? `: ${job.error.message}` : ""}`);
    return json(res, 200, { urls: job.urls || [] });
  }

  // Export files live on Canva's CDN without CORS headers, so the browser fetches them through here.
  if (route === "download") {
    const target = new URL(url.searchParams.get("url") || "", "https://invalid.example");
    if (target.protocol !== "https:" || !/(^|\.)canva\.com$/.test(target.hostname)) fail(400, "رابط غير مسموح");
    const r = await fetch(target);
    if (!r.ok || !r.body) fail(502, "تعذّر تنزيل الملف من Canva");
    res.writeHead(200, { "Content-Type": r.headers.get("content-type") || "application/octet-stream" });
    return Readable.fromWeb(r.body as any).pipe(res);
  }

  json(res, 404, { error: "غير موجود" });
}
