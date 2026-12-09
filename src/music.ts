import { HOSTED } from "./api.ts";

export type Track = {
  id: string;
  title: string;
  creator: string;
  url: string;
  page: string;
  seconds: number;
  license: string;
  credit: string;
};

const LICENSE_LABEL: Record<string, string> = { by: "CC BY", cc0: "CC0", pdm: "ملك عام" };

/**
 * Searches Openverse for music that may be used commercially and adapted (CC BY, CC0, public domain).
 * Share-alike and no-derivatives licences are left out: setting music to video counts as adapting it.
 */
export async function searchMusic(query: string): Promise<Track[]> {
  const q = new URLSearchParams({ q: query, category: "music", license: "by,cc0,pdm", page_size: "20" });
  const r = await fetch(`https://api.openverse.org/v1/audio/?${q}`);
  if (r.status === 429) throw new Error("تجاوزت حد البحث المجاني في مكتبة الموسيقى، حاول بعد دقيقة.");
  if (!r.ok) throw new Error("تعذّر الوصول إلى مكتبة الموسيقى الآن.");
  const body = (await r.json()) as { results: any[] };
  return body.results
    .filter((t) => t.url && t.duration)
    .map((t) => {
      const license = `${LICENSE_LABEL[t.license] ?? t.license}${t.license_version && t.license !== "pdm" ? ` ${t.license_version}` : ""}`;
      return {
        id: t.id,
        title: t.title || "بدون عنوان",
        creator: t.creator || "غير معروف",
        url: t.url,
        page: t.foreign_landing_url || t.url,
        seconds: t.duration / 1000,
        license,
        credit: `Music: "${t.title}" by ${t.creator || "Unknown"} (${license}) — ${t.foreign_landing_url || ""}`.trim(),
      };
    });
}

/** The file itself. Most sources send no CORS headers, so the local app fetches through its own server. */
export async function downloadTrack(t: Track): Promise<Blob> {
  const r = await fetch(HOSTED ? t.url : `/api/music/download?url=${encodeURIComponent(t.url)}`).catch(() => null);
  if (!r?.ok)
    throw new Error(
      HOSTED
        ? "هذا المصدر لا يسمح بالتنزيل المباشر من النسخة المنشورة. افتح صفحة المقطوعة ونزّلها ثم ارفعها، أو استخدم النسخة المحلية."
        : "تعذّر تنزيل المقطوعة من المصدر.",
    );
  const blob = await r.blob();
  return new Blob([blob], { type: blob.type.startsWith("audio/") ? blob.type : "audio/mpeg" });
}

/* ---------- YouTube / SoundCloud, local app only ---------- */

export type YtItem = { id: string; title: string; channel: string; seconds: number; url: string };

const post = (body: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

async function failure(r: Response): Promise<never> {
  const body = await r.json().catch(() => ({}));
  throw new Error(body.error || `خطأ ${r.status}`);
}

export const ytInstalled = () =>
  fetch("/api/youtube/status")
    .then((r) => r.json())
    .then((b) => Boolean(b.installed));

export async function ytSearch(q: string): Promise<YtItem[]> {
  const r = await fetch("/api/youtube/search", post({ q }));
  if (!r.ok) await failure(r);
  return (await r.json()).items;
}

/** Sent only after the user ticks the responsibility statement; the server refuses without it. */
export async function ytDownload(url: string): Promise<{ blob: Blob; title: string; channel: string; url: string }> {
  const r = await fetch("/api/youtube/audio", post({ url, acknowledged: true }));
  if (!r.ok) await failure(r);
  const meta = JSON.parse(decodeURIComponent(r.headers.get("X-Track-Meta") || "%7B%7D"));
  return { blob: await r.blob(), title: meta.title || "صوت", channel: meta.channel || "", url: meta.url || url };
}
