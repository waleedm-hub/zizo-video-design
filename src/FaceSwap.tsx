import { useEffect, useRef, useState } from "react";
import { drawMark, renderFaceSwap, type FaceMark } from "./imagefx.ts";
import type { Asset } from "./types.ts";

const START: FaceMark = { x: 0.5, y: 0.35, r: 0.18 };

function Marker(props: { label: string; images: Asset[]; id: string; onId: (id: string) => void; bitmap: ImageBitmap | null; mark: FaceMark; onMark: (m: FaceMark) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (canvas.current && props.bitmap) drawMark(canvas.current, props.bitmap, props.mark, 300);
  }, [props.bitmap, props.mark]);
  return (
    <div className="field">
      <span>{props.label}</span>
      <select value={props.id} onChange={(e) => props.onId(e.target.value)}>
        {props.images.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </select>
      <canvas
        ref={canvas}
        className="face-mark"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          props.onMark({ ...props.mark, x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height });
        }}
      />
      <input type="range" min={0.04} max={0.5} step={0.005} value={props.mark.r} onChange={(e) => props.onMark({ ...props.mark, r: +e.target.value })} aria-label={`حجم الوجه: ${props.label}`} />
    </div>
  );
}

/** Face replacement whose result is always a drawing (cartoon or pencil), never a realistic photo. */
export function FaceSwap(props: { images: Asset[]; onSave: (blob: Blob, name: string) => Promise<void>; onClose: () => void }) {
  const [srcId, setSrcId] = useState(props.images[0].id);
  const [dstId, setDstId] = useState((props.images[1] ?? props.images[0]).id);
  const [a, setA] = useState(START);
  const [b, setB] = useState(START);
  const [style, setStyle] = useState<"cartoon" | "sketch">("cartoon");
  const [src, setSrc] = useState<ImageBitmap | null>(null);
  const [dst, setDst] = useState<ImageBitmap | null>(null);
  const [saving, setSaving] = useState(false);
  const holder = useRef<HTMLDivElement>(null);

  const load = (id: string, set: (b: ImageBitmap | null) => void) => {
    let live = true;
    set(null);
    const asset = props.images.find((x) => x.id === id);
    if (asset) void createImageBitmap(asset.blob).then((bm) => live && set(bm));
    return () => {
      live = false;
    };
  };
  useEffect(() => load(srcId, setSrc), [srcId]);
  useEffect(() => load(dstId, setDst), [dstId]);

  useEffect(() => {
    if (src && dst && holder.current) holder.current.replaceChildren(renderFaceSwap(src, dst, a, b, style, 640));
  }, [src, dst, a, b, style]);

  async function save() {
    if (!src || !dst) return;
    setSaving(true);
    try {
      const c = renderFaceSwap(src, dst, a, b, style, 1920);
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.92));
      const name = props.images.find((x) => x.id === dstId)?.name.replace(/\.[^.]+$/, "") ?? "صورة";
      if (blob) await props.onSave(blob, `${name} (وجه كرتوني).jpg`);
      props.onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="overlay" onClick={() => !saving && props.onClose()}>
      <div className="dialog wide" onClick={(e) => e.stopPropagation()}>
        <h2>استبدال الوجه (ناتج كرتوني)</h2>
        <p className="muted small">اضغط على وسط الوجه في كل صورة واضبط حجم الدائرة بالشريط. الناتج يُحفظ دائماً كرسم كرتوني وليس كصورة واقعية. استخدم صوراً تملك حق استخدامها وبموافقة أصحابها.</p>
        <div className="img-edit">
          <div className="img-preview" ref={holder}>
            <span className="muted">جارٍ التحميل…</span>
          </div>
          <div className="form face-form">
            <Marker label="الوجه المأخوذ من" images={props.images} id={srcId} onId={setSrcId} bitmap={src} mark={a} onMark={setA} />
            <Marker label="يوضع على" images={props.images} id={dstId} onId={setDstId} bitmap={dst} mark={b} onMark={setB} />
            <div className="chips">
              <button className={`chip ${style === "cartoon" ? "on" : ""}`} onClick={() => setStyle("cartoon")}>
                كرتوني
              </button>
              <button className={`chip ${style === "sketch" ? "on" : ""}`} onClick={() => setStyle("sketch")}>
                رسم بالقلم
              </button>
            </div>
          </div>
        </div>
        <div className="row end">
          <button className="btn" onClick={props.onClose} disabled={saving}>
            إلغاء
          </button>
          <button className="btn primary" onClick={save} disabled={saving || !src || !dst}>
            {saving ? "…" : "حفظ كصورة جديدة"}
          </button>
        </div>
      </div>
    </div>
  );
}
