export type OpenImage = { id: string; title: string; creator: string; thumb: string; page: string; license: string; credit: string };

const LICENSE_LABEL: Record<string, string> = { by: "CC BY", cc0: "CC0", pdm: "ملك عام" };

/** Open-licensed pictures from Openverse that may be used commercially and edited. Its default filter leaves out sensitive results. */
export async function searchImages(query: string): Promise<OpenImage[]> {
  const q = new URLSearchParams({ q: query, license: "by,cc0,pdm", page_size: "20" });
  // The image index sometimes answers with a gateway timeout; a second or third try usually goes through.
  let r: Response | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    r = await fetch(`https://api.openverse.org/v1/images/?${q}`).catch(() => null);
    if (r && r.status < 500) break;
  }
  if (r?.status === 429) throw new Error("تجاوزت حد البحث المجاني، حاول بعد دقيقة.");
  if (!r?.ok) throw new Error("مكتبة الصور بطيئة الآن ولم تُجب. حاول مرة أخرى بعد قليل.");
  const body = (await r.json()) as { results: any[] };
  return body.results
    .filter((t) => t.thumbnail && !t.mature)
    .map((t) => {
      const license = `${LICENSE_LABEL[t.license] ?? t.license}${t.license_version && t.license !== "pdm" ? ` ${t.license_version}` : ""}`;
      return {
        id: t.id,
        title: t.title || "صورة",
        creator: t.creator || "",
        thumb: t.thumbnail,
        page: t.foreign_landing_url || t.url,
        license,
        credit: `Image: "${t.title || "Untitled"}"${t.creator ? ` by ${t.creator}` : ""} (${license}) — ${t.foreign_landing_url || ""}`.trim(),
      };
    });
}

/** Openverse serves the full picture through its own endpoint with CORS open, so this works without a server. */
export async function downloadImage(img: OpenImage): Promise<Blob> {
  const r = await fetch(`${img.thumb}?full_size=true`).catch(() => null);
  if (!r?.ok) throw new Error("تعذّر تنزيل هذه الصورة من مصدرها. جرّب صورة أخرى.");
  const blob = await r.blob();
  if (!blob.type.startsWith("image/")) throw new Error("تعذّر تنزيل هذه الصورة من مصدرها. جرّب صورة أخرى.");
  return blob;
}
