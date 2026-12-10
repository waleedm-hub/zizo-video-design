import { useEffect, useRef, useState } from "react";
import { renderCollage } from "./imagefx.ts";
import type { Asset } from "./types.ts";

const BACKGROUNDS: [string, string][] = [
  ["#0e0f14", "داكن"],
  ["#ffffff", "أبيض"],
  ["#f3e9dc", "كريمي"],
];

/** Arrange several pictures into one image. The order they are picked in is the order they are laid out in. */
export function Collage(props: { images: Asset[]; ratio: number; onSave: (blob: Blob, name: string) => Promise<void>; onClose: () => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [cols, setCols] = useState(2);
  const [gap, setGap] = useState(16);
  const [bg, setBg] = useState(BACKGROUNDS[0][0]);
  const [saving, setSaving] = useState(false);
  const bitmaps = useRef(new Map<string, ImageBitmap>());
  const holder = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(0);

  useEffect(() => {
    let live = true;
    for (const id of picked) {
      if (bitmaps.current.has(id)) continue;
      const a = props.images.find((x) => x.id === id);
      if (a) void createImageBitmap(a.blob).then((b) => live && (bitmaps.current.set(id, b), setReady((n) => n + 1)));
    }
    return () => {
      live = false;
    };
  }, [picked, props.images]);

  const loaded = () => picked.map((id) => bitmaps.current.get(id)).filter((b): b is ImageBitmap => !!b);

  useEffect(() => {
    if (!holder.current) return;
    const imgs = loaded();
    if (imgs.length < 2 || imgs.length !== picked.length) return;
    holder.current.replaceChildren(renderCollage(imgs, { cols, gap, bg, ratio: props.ratio, width: 540 }));
  }, [picked, cols, gap, bg, ready, props.ratio]);

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length < 9 ? [...p, id] : p));
  const move = (id: string, by: number) =>
    setPicked((p) => {
      const i = p.indexOf(id);
      const j = i + by;
      if (j < 0 || j >= p.length) return p;
      const q = [...p];
      [q[i], q[j]] = [q[j], q[i]];
      return q;
    });

  async function save() {
    const imgs = loaded();
    if (imgs.length < 2) return;
    setSaving(true);
    try {
      const wide = props.ratio >= 1 ? 1920 : 1080;
      const c = renderCollage(imgs, { cols, gap, bg, ratio: props.ratio, width: wide });
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.92));
      if (blob) await props.onSave(blob, `كولاج ${picked.length} صور.jpg`);
      props.onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="overlay" onClick={() => !saving && props.onClose()}>
      <div className="dialog wide" onClick={(e) => e.stopPropagation()}>
        <h2>ترتيب الصور في كولاج</h2>
        <div className="img-edit">
          <div className="img-preview" ref={holder}>
            <span className="muted">اختر صورتين على الأقل</span>
          </div>
          <div className="form">
            <div className="field">
              <span>اختر الصور بالترتيب الذي تريده ({picked.length}/9)</span>
              <div className="open-grid">
                {props.images.map((a) => {
                  const n = picked.indexOf(a.id);
                  return (
                    <button key={a.id} className={`media-thumb ${n >= 0 ? "picked" : ""}`} onClick={() => toggle(a.id)} title={a.name}>
                      {a.thumb && <img src={a.thumb} alt={a.name} />}
                      {n >= 0 && <span className="tag start">{n + 1}</span>}
                    </button>
                  );
                })}
              </div>
            </div>
            {picked.length > 1 && (
              <div className="field">
                <span>تغيير الترتيب</span>
                <div className="order-list">
                  {picked.map((id, i) => (
                    <div key={id} className="row">
                      <span className="grow" dir="auto">
                        {i + 1}. {props.images.find((a) => a.id === id)?.name}
                      </span>
                      <button className="link" onClick={() => move(id, -1)} disabled={i === 0} aria-label="تقديم">
                        ↑
                      </button>
                      <button className="link" onClick={() => move(id, 1)} disabled={i === picked.length - 1} aria-label="تأخير">
                        ↓
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="field">
              <span>عدد الأعمدة</span>
              <div className="chips">
                {[1, 2, 3].map((n) => (
                  <button key={n} className={`chip ${cols === n ? "on" : ""}`} onClick={() => setCols(n)}>
                    {n}
                  </button>
                ))}
              </div>
            </div>
            <label className="field">
              <span>المسافة بين الصور {gap}</span>
              <input type="range" min={0} max={60} step={2} value={gap} onChange={(e) => setGap(+e.target.value)} />
            </label>
            <div className="field">
              <span>الخلفية</span>
              <div className="chips">
                {BACKGROUNDS.map(([v, label]) => (
                  <button key={v} className={`chip ${bg === v ? "on" : ""}`} onClick={() => setBg(v)}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
        <div className="row end">
          <button className="btn" onClick={props.onClose} disabled={saving}>
            إلغاء
          </button>
          <button className="btn primary" onClick={save} disabled={saving || picked.length < 2}>
            {saving ? "…" : "حفظ كصورة جديدة"}
          </button>
        </div>
      </div>
    </div>
  );
}
