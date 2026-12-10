import { useEffect, useRef, useState } from "react";
import { DEFAULT_FX, STYLES, renderFx, type Fx } from "./imagefx.ts";
import type { Asset } from "./types.ts";

/** Adjust, crop and restyle one picture; saving adds the result to the library as a new image and keeps the original. */
export function ImageEditor(props: { asset: Asset; ratio: number; onSave: (blob: Blob, name: string) => Promise<void>; onClose: () => void }) {
  const [fx, setFx] = useState<Fx>(DEFAULT_FX);
  const [bitmap, setBitmap] = useState<ImageBitmap | null>(null);
  const [saving, setSaving] = useState(false);
  const holder = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    void createImageBitmap(props.asset.blob).then((b) => (live ? setBitmap(b) : b.close()));
    return () => {
      live = false;
    };
  }, [props.asset]);

  useEffect(() => {
    if (!bitmap || !holder.current) return;
    const c = renderFx(bitmap, fx, props.ratio, 640);
    holder.current.replaceChildren(c);
  }, [bitmap, fx, props.ratio]);

  const slider = (key: "brightness" | "contrast" | "saturation" | "sharpen" | "smooth", label: string, min = 0.4, max = 1.8) => (
    <label className="field">
      <span>
        {label} {Math.round(fx[key] * 100)}%
      </span>
      <input type="range" min={min} max={max} step={0.02} value={fx[key]} onChange={(e) => setFx({ ...fx, [key]: +e.target.value })} />
    </label>
  );

  async function save() {
    if (!bitmap) return;
    setSaving(true);
    try {
      const c = renderFx(bitmap, fx, props.ratio, fx.upscale ? 4096 : 1920);
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.92));
      if (blob) await props.onSave(blob, `${props.asset.name.replace(/\.[^.]+$/, "")} (معدّلة).jpg`);
      props.onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="overlay" onClick={() => !saving && props.onClose()}>
      <div className="dialog wide" onClick={(e) => e.stopPropagation()}>
        <h2>تعديل الصورة</h2>
        <div className="img-edit">
          <div className="img-preview" ref={holder}>
            <span className="muted">جارٍ التحميل…</span>
          </div>
          <div className="form">
            <div className="field">
              <span>النمط</span>
              <div className="chips">
                {STYLES.map(([id, label]) => (
                  <button key={id} className={`chip ${fx.style === id ? "on" : ""}`} onClick={() => setFx({ ...fx, style: id })}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="row">
              <button className={`btn ${fx.auto ? "primary" : ""}`} onClick={() => setFx({ ...fx, auto: !fx.auto, sharpen: fx.auto ? 0 : Math.max(fx.sharpen, 0.3) })}>
                {fx.auto ? "✓ تحسين تلقائي" : "تحسين تلقائي"}
              </button>
            </div>
            {slider("sharpen", "الحدّة", 0, 1)}
            {slider("smooth", "تنعيم", 0, 1)}
            {slider("brightness", "السطوع")}
            {slider("contrast", "التباين")}
            {slider("saturation", "تشبّع الألوان")}
            <label className="check">
              <input type="checkbox" checked={fx.crop} onChange={(e) => setFx({ ...fx, crop: e.target.checked })} /> قصّ على مقاس المشروع
            </label>
            <label className="check">
              <input type="checkbox" checked={fx.upscale} onChange={(e) => setFx({ ...fx, upscale: e.target.checked })} /> تكبير الحجم ×2 عند الحفظ
            </label>
            <button className="link" onClick={() => setFx(DEFAULT_FX)}>
              إعادة الضبط
            </button>
          </div>
        </div>
        <div className="row end">
          <button className="btn" onClick={props.onClose} disabled={saving}>
            إلغاء
          </button>
          <button className="btn primary" onClick={save} disabled={saving || !bitmap}>
            {saving ? "…" : "حفظ كصورة جديدة"}
          </button>
        </div>
      </div>
    </div>
  );
}
