import { useEffect, useRef, useState } from "react";
import { HOSTED, api, askAssistant, canvaLogout, type CanvaStatus } from "./api.ts";
import { beatGrid, snapToBeats } from "./beats.ts";
import { downloadTrack, searchMusic, ytDownload, ytInstalled, ytSearch, type Track, type YtItem } from "./music.ts";
import { Collage } from "./Collage.tsx";
import { FaceSwap } from "./FaceSwap.tsx";
import { ImageEditor } from "./ImageEditor.tsx";
import { downloadImage, searchImages, type OpenImage } from "./images.ts";
import { analyzeReference, type Reference } from "./media.ts";
import { RIGHTS_LABEL, fmtTime, presetOf, uid, type Asset, type AudioTrack, type Project, type Rights, type Scene } from "./types.ts";

type Update = (fn: (p: Project) => Project) => void;
type Blobs = { blob: Blob; name: string }[];

export type Plan = {
  reply: string;
  scenes: Pick<Scene, "assetId" | "duration" | "fit" | "motion" | "transition" | "text" | "textPos" | "textSize" | "textColor" | "textBg" | "bg">[];
  audio: Pick<AudioTrack, "assetId" | "role" | "start" | "volume" | "loop">[];
  caption: string;
  hashtags: string[];
};

/* ---------- الوسائط ---------- */

export function MediaPanel(props: {
  assets: Asset[];
  ratio: number;
  onUpload: (files: File[]) => void;
  onImport: (items: Blobs, rights?: Rights) => Promise<Asset[]>;
  onAdd: (a: Asset) => void;
  onDelete: (a: Asset) => void;
}) {
  const [editing, setEditing] = useState<Asset | null>(null);
  const [collage, setCollage] = useState(false);
  const [faces, setFaces] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const visual = props.assets.filter((a) => a.kind !== "audio");
  return (
    <div
      className={`panel ${over ? "drop" : ""}`}
      onDragOver={(e) => (e.preventDefault(), setOver(true))}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        props.onUpload([...e.dataTransfer.files]);
      }}
    >
      <input
        ref={input}
        type="file"
        hidden
        multiple
        accept="image/*,video/*"
        onChange={(e) => {
          props.onUpload([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
      <button className="btn primary wide" onClick={() => input.current?.click()}>
        رفع صور ومقاطع
      </button>
      <p className="muted small">أو اسحب الملفات إلى هنا. اضغط على أي عنصر لإضافته إلى نهاية المقطع.</p>
      {props.assets.filter((a) => a.kind === "image").length > 1 && (
        <button className="btn wide" onClick={() => setCollage(true)}>
          ترتيب عدة صور في كولاج
        </button>
      )}
      {props.assets.some((a) => a.kind === "image") && (
        <button className="btn wide" onClick={() => setFaces(true)}>
          استبدال الوجه (كرتوني)
        </button>
      )}
      <div className="media-grid">
        {visual.map((a) => (
          <div key={a.id} className="media">
            <button className="media-thumb" onClick={() => props.onAdd(a)} title={`إضافة «${a.name}» إلى المقطع`}>
              {a.thumb && <img src={a.thumb} alt={a.name} />}
              {a.kind === "video" && <span className="tag">{fmtTime(a.duration ?? 0)}</span>}
              {a.source === "canva" && <span className="tag start">Canva</span>}
            </button>
            <div className="media-name">
              <span dir="auto">{a.name}</span>
              {a.kind === "image" && (
                <button className="link" onClick={() => setEditing(a)}>
                  تعديل
                </button>
              )}
              <button className="link danger" onClick={() => props.onDelete(a)} aria-label={`حذف ${a.name}`}>
                ×
              </button>
            </div>
          </div>
        ))}
      </div>
      {!visual.length && <p className="muted center">لا توجد وسائط بعد.</p>}
      <OpenImages
        onAdd={async (img) => {
          await props.onImport([{ blob: await downloadImage(img), name: `${img.title}.jpg` }], {
            kind: "licensed",
            note: `${img.license}${img.creator ? `، ${img.creator}` : ""}`,
            credit: img.credit,
            at: Date.now(),
          });
        }}
      />
      {faces && (
        <FaceSwap
          images={props.assets.filter((a) => a.kind === "image")}
          onClose={() => setFaces(false)}
          onSave={async (blob, name) => {
            await props.onImport([{ blob, name }]);
          }}
        />
      )}
      {collage && (
        <Collage
          images={props.assets.filter((a) => a.kind === "image")}
          ratio={props.ratio}
          onClose={() => setCollage(false)}
          onSave={async (blob, name) => {
            await props.onImport([{ blob, name }]);
          }}
        />
      )}
      {editing && (
        <ImageEditor
          asset={editing}
          ratio={props.ratio}
          onClose={() => setEditing(null)}
          onSave={async (blob, name) => {
            // An edited picture keeps the licence and credit of the picture it came from.
            await props.onImport([{ blob, name }], editing.rights);
          }}
        />
      )}
    </div>
  );
}

const IMAGE_IDEAS: [string, string][] = [
  ["طبيعة", "nature landscape"],
  ["مدينة", "city skyline night"],
  ["خلفيات", "abstract background"],
  ["فضاء", "space galaxy"],
  ["تشريح", "anatomy diagram"],
  ["أحياء", "cell biology microscope"],
  ["هيكل عظمي", "human skeleton diagram"],
  ["قلب", "heart anatomy"],
];

/** Open-licensed pictures and educational diagrams: search, then add to the library with the licence and credit kept. */
function OpenImages({ onAdd }: { onAdd: (img: OpenImage) => Promise<void> }) {
  const [q, setQ] = useState("");
  const [items, setItems] = useState<OpenImage[] | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  async function search(query: string) {
    if (!query.trim()) return;
    setBusy("search");
    setError("");
    try {
      setItems(await searchImages(query));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="track">
      <b>صور ورسوم تعليمية مفتوحة المصدر</b>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          void search(q);
        }}
      >
        <input className="input grow" dir="auto" placeholder="ابحث بالإنجليزية…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="بحث الصور" />
        <button className="btn" disabled={!!busy}>
          {busy === "search" ? "…" : "بحث"}
        </button>
      </form>
      <div className="chips">
        {IMAGE_IDEAS.map(([label, query]) => (
          <button key={label} className="chip" disabled={!!busy} onClick={() => (setQ(query), void search(query))}>
            {label}
          </button>
        ))}
      </div>
      {error && <p className="err small">{error}</p>}
      {items && !items.length && <p className="muted small">لا نتائج. جرّب كلمة أخرى.</p>}
      {items && items.length > 0 && (
        <div className="open-grid">
          {items.map((img) => (
            <button
              key={img.id}
              className="media-thumb"
              disabled={!!busy}
              title={`${img.title}${img.creator ? ` — ${img.creator}` : ""} (${img.license})`}
              onClick={async () => {
                setBusy(img.id);
                setError("");
                try {
                  await onAdd(img);
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy("");
                }
              }}
            >
              <img src={img.thumb} alt={img.title} loading="lazy" />
              <span className="tag">{busy === img.id ? "…" : "+ أضف"}</span>
            </button>
          ))}
        </div>
      )}
      <p className="muted small">من Openverse: صور يُسمح باستخدامها تجارياً وتعديلها. نسبة العمل تُحفظ وتُنسخ مع وصف المنشور.</p>
    </div>
  );
}

/* ---------- الصوت ---------- */

function useRecorder(onDone: (blob: Blob) => void) {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const rec = useRef<MediaRecorder | null>(null);
  useEffect(() => {
    if (!recording) return;
    const h = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(h);
  }, [recording]);
  useEffect(() => () => rec.current?.stream.getTracks().forEach((t) => t.stop()), []);

  async function start() {
    setError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const r = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      r.ondataavailable = (e) => chunks.push(e.data);
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        onDone(new Blob(chunks, { type: r.mimeType }));
      };
      r.start();
      rec.current = r;
      setSeconds(0);
      setRecording(true);
    } catch {
      setError("تعذّر الوصول إلى الميكروفون. اسمح للمتصفح باستخدامه ثم حاول مجدداً.");
    }
  }
  function stop() {
    rec.current?.stop();
    setRecording(false);
  }
  return { recording, seconds, error, start, stop };
}

export function AudioPanel(props: {
  project: Project;
  assets: Asset[];
  time: number;
  update: Update;
  onImport: (items: Blobs, source: Asset["source"], rights: Rights) => Promise<Asset[]>;
  onDelete: (a: Asset) => void;
}) {
  const { project, update } = props;
  const input = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<File[]>([]);
  const [rightsKind, setRightsKind] = useState<"own" | "licensed">("own");
  const [rightsNote, setRightsNote] = useState("");
  const [agreed, setAgreed] = useState(false);
  const grid = beatGrid(project, props.assets);
  const audio = props.assets.filter((a) => a.kind === "audio");
  const nameOf = (id: string) => audio.find((a) => a.id === id)?.name ?? "ملف محذوف";

  const addTrack = (a: Asset, role: AudioTrack["role"], start = 0) =>
    update((p) => ({
      ...p,
      audio: [...p.audio, { id: uid(), assetId: a.id, role, start, volume: role === "music" ? 0.6 : 1, loop: false, fadeOut: role === "music" }],
    }));
  const patch = (id: string, v: Partial<AudioTrack>) => update((p) => ({ ...p, audio: p.audio.map((t) => (t.id === id ? { ...t, ...v } : t)) }));

  const recorder = useRecorder(async (blob) => {
    const n = audio.filter((a) => a.source === "record").length + 1;
    const [a] = await props.onImport([{ blob, name: `تسجيل صوتي ${n}` }], "record", { kind: "recorded", note: "تسجيل مباشر داخل التطبيق", at: Date.now() });
    if (a) addTrack(a, "voice", +props.time.toFixed(1));
  });

  return (
    <div className="panel">
      <input
        ref={input}
        type="file"
        hidden
        multiple
        accept="audio/*,video/*"
        onChange={(e) => {
          setPending([...(e.target.files ?? [])]);
          setAgreed(false);
          e.target.value = "";
        }}
      />
      <div className="row">
        <button className="btn primary grow" onClick={() => input.current?.click()}>
          رفع ملف صوتي
        </button>
        <button className={`btn grow ${recorder.recording ? "rec" : ""}`} onClick={recorder.recording ? recorder.stop : recorder.start}>
          {recorder.recording ? `■ إيقاف (${fmtTime(recorder.seconds)})` : "● تسجيل صوتي"}
        </button>
      </div>
      {recorder.error && <p className="err small">{recorder.error}</p>}
      {pending.length > 0 && (
        <form
          className="track"
          onSubmit={(e) => {
            e.preventDefault();
            void props.onImport(
              pending.map((f) => ({ blob: f, name: f.name })),
              "upload",
              { kind: rightsKind, note: rightsNote.trim(), at: Date.now() },
            );
            setPending([]);
            setRightsNote("");
          }}
        >
          <b>إقرار حقوق الاستخدام</b>
          <div className="small muted" dir="auto">
            {pending.map((f) => f.name).join("، ")}
          </div>
          <label className="check">
            <input type="radio" checked={rightsKind === "own"} onChange={() => setRightsKind("own")} /> من إنتاجي وأملك حقوقه كاملة
          </label>
          <label className="check">
            <input type="radio" checked={rightsKind === "licensed"} onChange={() => setRightsKind("licensed")} /> مرخّص لي استخدامه
          </label>
          <input
            className="input"
            dir="auto"
            required={rightsKind === "licensed"}
            value={rightsNote}
            onChange={(e) => setRightsNote(e.target.value)}
            placeholder={rightsKind === "licensed" ? "مصدر الترخيص، مثل: Pixabay Music أو رقم الرخصة" : "ملاحظة (اختياري)"}
          />
          <label className="check">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /> أقرّ بأن لي حق استخدام هذا الصوت في محتوى منشور
          </label>
          <div className="row end">
            <button type="button" className="btn sm" onClick={() => setPending([])}>
              إلغاء
            </button>
            <button className="btn sm primary" disabled={!agreed}>
              حفظ الإقرار ورفع
            </button>
          </div>
        </form>
      )}
      <p className="muted small">
        يُقبل MP3 و WAV و M4A، وكذلك ملف فيديو تملكه لاستخراج صوته. التسجيل يوضع عند موضع التشغيل الحالي ({fmtTime(props.time)}).
      </p>

      <MusicLibrary
        onAdd={async (t) => {
          const [a] = await props.onImport([{ blob: await downloadTrack(t), name: `${t.title} — ${t.creator}.mp3` }], "upload", {
            kind: "licensed",
            note: `${t.license}، ${t.creator}`,
            credit: t.credit,
            at: Date.now(),
          });
          if (a) addTrack(a, "music");
        }}
      />

      <YouTubeBox
        onAdd={async (link) => {
          const t = await ytDownload(link);
          const [a] = await props.onImport([{ blob: t.blob, name: t.title }], "upload", {
            kind: "self",
            note: `يوتيوب${t.channel ? `، ${t.channel}` : ""} — ${t.url}`,
            at: Date.now(),
          });
          if (a) addTrack(a, "music");
        }}
      />

      <h4>ملفات المشروع الصوتية</h4>
      {!audio.length && <p className="muted small">لا توجد ملفات صوتية بعد.</p>}
      {audio.map((a) => (
        <div key={a.id} className="list-item">
          <div className="grow">
            <div dir="auto" className="ellipsis">
              {a.name}
            </div>
            <div className="muted small">
              {fmtTime(a.duration ?? 0)}
              {a.bpm ? ` · ${Math.round(a.bpm)} BPM` : ""}
              {a.rights ? ` · ${RIGHTS_LABEL[a.rights.kind]}${a.rights.note ? ` (${a.rights.note})` : ""}` : ""}
            </div>
          </div>
          <button className="btn sm" onClick={() => addTrack(a, "music")}>
            + موسيقى
          </button>
          <button className="btn sm" onClick={() => addTrack(a, "voice", +props.time.toFixed(1))}>
            + تعليق
          </button>
          <button className="link danger" onClick={() => props.onDelete(a)} aria-label={`حذف ${a.name}`}>
            ×
          </button>
        </div>
      ))}

      <h4>المسارات في المقطع</h4>
      {grid && (
        <button className="btn wide" disabled={!project.scenes.length} onClick={() => update((p) => ({ ...p, scenes: snapToBeats(p.scenes, grid) }))}>
          مزامنة القطعات مع الإيقاع ({Math.round(grid.bpm)} BPM)
        </button>
      )}
      {!project.audio.length && <p className="muted small">أضف موسيقى أو تعليقاً صوتياً من المكتبة أعلاه.</p>}
      {project.audio.map((t) => (
        <div key={t.id} className="track">
          <div className="row">
            <span className={`badge ${t.role}`}>{t.role === "music" ? "موسيقى" : "تعليق صوتي"}</span>
            <span dir="auto" className="grow ellipsis">
              {nameOf(t.assetId)}
            </span>
            <button className="link danger" onClick={() => update((p) => ({ ...p, audio: p.audio.filter((x) => x.id !== t.id) }))}>
              إزالة
            </button>
          </div>
          <div className="two">
            <label className="field">
              <span>يبدأ عند (ث)</span>
              <input className="input" type="number" min={0} step={0.1} value={t.start} onChange={(e) => patch(t.id, { start: Math.max(0, +e.target.value || 0) })} />
            </label>
            <label className="field">
              <span>مستوى الصوت {Math.round(t.volume * 100)}%</span>
              <input type="range" min={0} max={1} step={0.05} value={t.volume} onChange={(e) => patch(t.id, { volume: +e.target.value })} />
            </label>
          </div>
          <div className="row">
            <label className="check">
              <input type="checkbox" checked={t.loop} onChange={(e) => patch(t.id, { loop: e.target.checked })} /> تكرار حتى النهاية
            </label>
            <label className="check">
              <input type="checkbox" checked={t.fadeOut} onChange={(e) => patch(t.id, { fadeOut: e.target.checked })} /> خفوت في النهاية
            </label>
          </div>
        </div>
      ))}

    </div>
  );
}

const MOODS: [string, string][] = [
  ["حماسي", "upbeat energetic"],
  ["هادئ", "calm ambient"],
  ["سينمائي", "cinematic epic"],
  ["شرقي", "arabic oud"],
  ["مرح", "happy fun"],
  ["إلكتروني", "electronic beat"],
  ["بيانو", "piano emotional"],
];

/** Search, preview and one-click add from a library of music cleared for commercial use. */
function MusicLibrary({ onAdd }: { onAdd: (t: Track) => Promise<void> }) {
  const [q, setQ] = useState("");
  const [tracks, setTracks] = useState<Track[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState("");
  const [playing, setPlaying] = useState("");
  const [error, setError] = useState("");
  const player = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => player.current?.pause(), []);

  async function search(query: string) {
    if (!query.trim()) return;
    setBusy(true);
    setError("");
    try {
      setTracks(await searchMusic(query));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function toggle(t: Track) {
    player.current?.pause();
    if (playing === t.id) return setPlaying("");
    const a = new Audio(t.url);
    a.onended = () => setPlaying("");
    void a.play().catch(() => setPlaying(""));
    player.current = a;
    setPlaying(t.id);
  }

  return (
    <div className="track">
      <b>موسيقى مرخّصة جاهزة</b>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          void search(q);
        }}
      >
        <input className="input grow" dir="auto" placeholder="ابحث بالإنجليزية: مزاج، آلة، نوع…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="بحث الموسيقى" />
        <button className="btn" disabled={busy}>
          {busy ? "…" : "بحث"}
        </button>
      </form>
      <div className="chips">
        {MOODS.map(([label, query]) => (
          <button key={label} className="chip" disabled={busy} onClick={() => (setQ(query), void search(query))}>
            {label}
          </button>
        ))}
      </div>
      {error && <p className="err small">{error}</p>}
      {tracks && !tracks.length && <p className="muted small">لا نتائج. جرّب كلمة أخرى.</p>}
      {tracks && tracks.length > 0 && (
        <div className="music-list">
          {tracks.map((t) => (
            <div key={t.id} className="list-item">
              <button className="btn sm" onClick={() => toggle(t)} aria-label={playing === t.id ? "إيقاف المعاينة" : "استماع"}>
                {playing === t.id ? "❚❚" : "▶"}
              </button>
              <div className="grow">
                <div dir="auto" className="ellipsis">
                  {t.title}
                </div>
                <div className="muted small ellipsis" dir="auto">
                  {t.creator} · {fmtTime(t.seconds)} · {t.license}
                </div>
              </div>
              <button
                className="btn sm primary"
                disabled={!!adding}
                onClick={async () => {
                  player.current?.pause();
                  setPlaying("");
                  setAdding(t.id);
                  setError("");
                  try {
                    await onAdd(t);
                  } catch (e) {
                    setError((e as Error).message);
                  } finally {
                    setAdding("");
                  }
                }}
              >
                {adding === t.id ? "…" : "+ أضف"}
              </button>
              <a className="link" href={t.page} target="_blank" rel="noreferrer" title="صفحة المقطوعة">
                ↗
              </a>
            </div>
          ))}
        </div>
      )}
      <p className="muted small">من Openverse: مقطوعات يُسمح باستخدامها تجارياً وتعديلها. الترخيص ونسبة العمل تُحفظان مع الملف وتُضافان لوصف المنشور عند النسخ.</p>
    </div>
  );
}

const YT_IDEAS = ["شيلات حماسية", "شيلات سعودية حماسية", "شيلات طرب بدون إيقاع", "إيقاع خليجي حماسي"];

/** Search YouTube or paste a link, then pull the audio into the project. Local app only, behind the user's own responsibility statement. */
function YouTubeBox({ onAdd }: { onAdd: (url: string) => Promise<void> }) {
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [q, setQ] = useState("");
  const [items, setItems] = useState<YtItem[] | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const check = () => ytInstalled().then(setInstalled, () => setInstalled(false));
  useEffect(() => {
    if (!HOSTED) void check();
  }, []);

  async function add(link: string, id: string) {
    setBusy(id);
    setError("");
    try {
      await onAdd(link);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function submit(text: string) {
    const value = text.trim();
    if (!value) return;
    if (/^https?:\/\//i.test(value)) {
      if (!agreed) return setError("ضع علامة على الإقرار أولاً.");
      return add(value, "link");
    }
    setBusy("search");
    setError("");
    try {
      setItems(await ytSearch(value));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  if (HOSTED)
    return (
      <div className="track">
        <b>من يوتيوب</b>
        <p className="muted small">إضافة الصوت من يوتيوب تعمل في النسخة المحلية من التطبيق فقط.</p>
      </div>
    );

  return (
    <div className="track">
      <b>من يوتيوب (شيلات وغيرها)</b>
      {installed === false ? (
        <>
          <p className="small">تحتاج هذه الميزة أداة التنزيل المجانية yt-dlp مرة واحدة. شغّل هذا الأمر في الطرفية ثم اضغط «تحقّق»:</p>
          <code dir="ltr">brew install yt-dlp</code>
          <button className="btn sm" onClick={check}>
            تحقّق
          </button>
        </>
      ) : (
        <>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              void submit(q);
            }}
          >
            <input className="input grow" dir="auto" placeholder="الصق رابطاً أو اكتب للبحث…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="رابط أو بحث يوتيوب" />
            <button className="btn" disabled={!!busy || installed === null}>
              {busy === "search" || busy === "link" ? "…" : /^https?:\/\//i.test(q.trim()) ? "أضف" : "بحث"}
            </button>
          </form>
          <div className="chips">
            {YT_IDEAS.map((idea) => (
              <button key={idea} className="chip" disabled={!!busy} onClick={() => (setQ(idea), void submit(idea))}>
                {idea}
              </button>
            ))}
          </div>
          <label className="check">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
            أقرّ أن استخدام هذا الصوت على مسؤوليتي، وأتحمّل أي مطالبة بحقوقه أو كتم أو حذف للمقطع من المنصات.
          </label>
          {error && <p className="err small">{error}</p>}
          {items && !items.length && <p className="muted small">لا نتائج.</p>}
          {items && items.length > 0 && (
            <div className="music-list">
              {items.map((t) => (
                <div key={t.id} className="list-item">
                  <div className="grow">
                    <div dir="auto" className="ellipsis">
                      {t.title}
                    </div>
                    <div className="muted small ellipsis" dir="auto">
                      {t.channel} · {fmtTime(t.seconds)}
                    </div>
                  </div>
                  <button className="btn sm primary" disabled={!!busy || !agreed} title={agreed ? "" : "ضع علامة على الإقرار أولاً"} onClick={() => add(t.url, t.id)}>
                    {busy === t.id ? "…" : "+ أضف"}
                  </button>
                  <a className="link" href={t.url} target="_blank" rel="noreferrer" title="استماع على يوتيوب">
                    ↗
                  </a>
                </div>
              ))}
            </div>
          )}
          <p className="muted small">الإقرار يُحفظ مع الملف. تنبيه: المنصات قد تكتم أو تحذف المقطع الذي فيه صوت محمي.</p>
        </>
      )}
    </div>
  );
}

/* ---------- مساعد Claude ---------- */

type Msg = { role: "user" | "assistant"; text: string; error?: boolean };
const IDEAS = ["رتّب وسائطي في مقطع جذّاب مدته 15 ثانية مع بداية تشدّ الانتباه", "أضف عنواناً قصيراً لكل مشهد", "اجعل الإيقاع أسرع واكتب وصفاً وهاشتاقات"];

export function AssistantPanel(props: { project: Project; assets: Asset[]; onApply: (plan: Plan, sync: boolean) => void }) {
  const { project, assets } = props;
  const [text, setText] = useState("");
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [busy, setBusy] = useState(false);
  const [sync, setSync] = useState(true);
  const [ref, setRef] = useState<Reference | null>(null);
  const [refProgress, setRefProgress] = useState<number | null>(null);
  const [refError, setRefError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const visual = assets.filter((a) => a.kind !== "audio");

  async function pickReference(file?: File) {
    if (!file) return;
    setRefError("");
    setRef(null);
    setRefProgress(0);
    try {
      setRef(await analyzeReference(file, setRefProgress));
    } catch (e) {
      setRefError((e as Error).message);
    } finally {
      setRefProgress(null);
    }
  }

  async function send(instruction: string) {
    if (busy || (!instruction.trim() && !ref)) return;
    const shown = instruction.trim() || `سوِّ لي مقطعاً مثل «${ref!.name}» بوسائطي`;
    const history = msgs.filter((m) => !m.error).map(({ role, text }) => ({ role, text }));
    setMsgs((m) => [...m, { role: "user", text: shown }]);
    setText("");
    setBusy(true);
    try {
      const plan = await askAssistant({
          instruction,
          history,
          reference: ref,
          project: {
            name: project.name,
            platform: presetOf(project.presetId).platform,
            width: project.width,
            height: project.height,
            scenes: project.scenes.map(({ id: _id, videoStart: _v, muted: _m, ...s }) => s),
            audio: project.audio.map(({ id: _id, fadeOut: _f, ...t }) => t),
          },
          assets: assets.map(({ id, kind, name, duration, width, height, thumb, bpm }) => ({ id, kind, name, duration, width, height, thumb, bpm })),
      });
      props.onApply(plan, sync);
      const extra = [plan.caption && `الوصف: ${plan.caption}`, plan.hashtags.length && plan.hashtags.join(" ")].filter(Boolean).join("\n");
      setMsgs((m) => [...m, { role: "assistant", text: [plan.reply, extra].filter(Boolean).join("\n\n") }]);
    } catch (e) {
      setMsgs((m) => [...m, { role: "assistant", text: (e as Error).message, error: true }]);
    } finally {
      setBusy(false);
    }
  }

  /** Works without Claude: copies only the reference's shot lengths onto the user's media, in library order. */
  function matchRhythm() {
    if (!ref || !visual.length) return;
    const bounds = [0, ...ref.cuts, ref.duration];
    const durations = bounds.slice(0, -1).map((b, i) => Math.max(0.3, +(bounds[i + 1] - b).toFixed(2)));
    props.onApply(
      {
      reply: "",
      scenes: durations.map((duration, i) => ({
        assetId: visual[i % visual.length].id,
        duration,
        fit: "cover",
        motion: visual[i % visual.length].kind === "image" ? (i % 2 ? "zoomOut" : "zoomIn") : "none",
        transition: "cut",
        text: "",
        textPos: "bottom",
        textSize: "m",
        textColor: "#ffffff",
        textBg: false,
        bg: "#000000",
      })),
      audio: project.audio,
      caption: "",
      hashtags: [],
      },
      false,
    );
    setMsgs((m) => [...m, { role: "assistant", text: `طُبّق إيقاع «${ref.name}»: ${durations.length} لقطة في ${fmtTime(ref.duration)} على وسائطك بترتيب المكتبة.` }]);
  }

  return (
    <div className="panel chat">
      <div className="ref-box">
        <input ref={input} type="file" hidden accept="video/*" onChange={(e) => (void pickReference(e.target.files?.[0]), (e.target.value = ""))} />
        <b>سوِّ لي زي هذا المقطع</b>
        {ref ? (
          <>
            <div className="ref-frames">
              {ref.frames.slice(0, 6).map((f) => (
                <img key={f.t} src={f.dataUrl} alt="" />
              ))}
            </div>
            <div className="small">
              <span dir="auto">{ref.name}</span> · {fmtTime(ref.duration)} · {ref.cuts.length + 1} لقطة
            </div>
            <div className="row">
              <button className="btn sm" onClick={matchRhythm} disabled={!visual.length} title="بدون Claude: ينسخ أطوال اللقطات فقط">
                طابق الإيقاع فقط
              </button>
              <button className="link" onClick={() => input.current?.click()}>
                تغيير
              </button>
              <button className="link danger" onClick={() => setRef(null)}>
                إزالة
              </button>
            </div>
          </>
        ) : refProgress !== null ? (
          <div className="progress">
            <i style={{ width: `${Math.round(refProgress * 100)}%` }} />
          </div>
        ) : (
          <>
            <p className="muted small">ارفع مقطعاً يعجبك؛ يُحلَّل إيقاعه ولقطاته، ثم يبني Claude مقطعك على نمطه بصورك وموسيقاك.</p>
            <button className="btn sm" onClick={() => input.current?.click()}>
              اختيار مقطع مرجعي
            </button>
          </>
        )}
        {refError && <p className="err small">{refError}</p>}
      </div>

      <div className="msgs">
        {!msgs.length && (
          <div className="ideas">
            {IDEAS.map((i) => (
              <button key={i} className="chip" onClick={() => send(i)} disabled={busy}>
                {i}
              </button>
            ))}
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={`msg ${m.role} ${m.error ? "error" : ""}`} dir="auto">
            {m.text}
            {m.error && (
              <a className="btn sm" href="#settings" style={{ display: "flex", marginTop: 8 }}>
                ⚙ فتح الإعدادات والربط
              </a>
            )}
          </div>
        ))}
        {busy && <div className="msg assistant muted">Claude يجهّز المقطع…</div>}
      </div>

      <label className="check">
        <input type="checkbox" checked={sync} onChange={(e) => setSync(e.target.checked)} /> مزامنة القطعات مع إيقاع الموسيقى تلقائياً
      </label>
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send(text);
        }}
      >
        <textarea
          className="input"
          rows={3}
          dir="auto"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send(text);
            }
          }}
          placeholder={ref ? "مثال: مثل المرجع لكن بصوري، وأضف اسم المتجر في البداية" : "اكتب ما تريده: ترتيب، نصوص، إيقاع، وصف…"}
        />
        <button className="btn primary" disabled={busy || (!text.trim() && !ref)}>
          {busy ? "…" : "نفّذ"}
        </button>
      </form>
    </div>
  );
}

/* ---------- Canva ---------- */

type Design = { id: string; title: string; thumb: string | null; editUrl: string | null; pages: number };

export function CanvaPanel(props: { project: Project; onImport: (items: Blobs) => Promise<Asset[]> }) {
  const [status, setStatus] = useState<CanvaStatus | null>(null);
  const [designs, setDesigns] = useState<Design[]>([]);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const load = (q = "") => {
    setError("");
    api<{ items: Design[] }>(`/api/canva/designs?query=${encodeURIComponent(q)}`)
      .then((r) => setDesigns(r.items))
      .catch((e) => {
        setError(e.message);
        void api<CanvaStatus>("/api/canva/status").then(setStatus);
      });
  };
  useEffect(() => {
    api<CanvaStatus>("/api/canva/status")
      .then((s) => {
        setStatus(s);
        if (s.connected) load();
      })
      .catch((e) => setError(e.message));
  }, []);

  async function importDesign(d: Design, type: "png" | "mp4") {
    setBusy(d.id);
    setError("");
    try {
      const { urls } = await api<{ urls: string[] }>("/api/canva/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ designId: d.id, type, vertical: props.project.height > props.project.width }),
      });
      const items: Blobs = [];
      for (const [i, u] of urls.entries()) {
        const r = await fetch(`/api/canva/download?url=${encodeURIComponent(u)}`);
        if (!r.ok) throw new Error("تعذّر تنزيل الملف من Canva");
        const blob = await r.blob();
        items.push({ blob: new Blob([blob], { type: type === "mp4" ? "video/mp4" : "image/png" }), name: `${d.title}${urls.length > 1 ? ` (${i + 1})` : ""}.${type}` });
      }
      await props.onImport(items);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  if (!status)
    return (
      <div className={`panel ${error ? "" : "muted"}`}>
        {error ? <p className="note small">ربط Canva يعمل في النسخة المحلية من التطبيق فقط. هنا: صدّر تصميمك من Canva كصورة أو فيديو وارفعه من تبويب «الوسائط».</p> : "جارٍ التحقق…"}
      </div>
    );

  if (!status.configured)
    return (
      <div className="panel">
        <h4>ربط Canva</h4>
        <p className="small">اربط Canva مرة واحدة لتتصفح تصاميمك وتستوردها هنا مباشرة.</p>
        <a className="btn primary wide" href="#settings">
          ⚙ فتح الإعدادات والربط
        </a>
        <p className="muted small">إلى ذلك الحين: صدّر التصميم من Canva كصورة أو فيديو وارفعه من تبويب «الوسائط».</p>
      </div>
    );

  if (!status.connected)
    return (
      <div className="panel">
        <h4>ربط Canva</h4>
        <p className="small">اربط حسابك لتتصفح تصاميمك وتستوردها كصور أو مقاطع.</p>
        <a className="btn primary wide" href={`/api/canva/login?return=${encodeURIComponent(location.hash)}`}>
          ربط حساب Canva
        </a>
        {location.hostname !== "127.0.0.1" && (
          <p className="note small">
            Canva يشترط العنوان 127.0.0.1 محلياً. افتح التطبيق من <code dir="ltr">http://127.0.0.1:{location.port}</code> قبل الربط حتى تبقى مشاريعك ظاهرة بعد العودة.
          </p>
        )}
        {error && <p className="err small">{error}</p>}
      </div>
    );

  return (
    <div className="panel">
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          load(query);
        }}
      >
        <input className="input grow" placeholder="ابحث في تصاميمك…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <button className="btn">بحث</button>
      </form>
      {error && <p className="err small">{error}</p>}
      <div className="media-grid">
        {designs.map((d) => (
          <div key={d.id} className="media">
            <div className="media-thumb static">{d.thumb ? <img src={d.thumb} alt={d.title} /> : <span className="muted small">بدون معاينة</span>}</div>
            <div className="media-name">
              <span dir="auto">{d.title}</span>
            </div>
            <div className="row tight">
              <button className="btn sm" disabled={!!busy} onClick={() => importDesign(d, "png")}>
                {busy === d.id ? "…" : "صورة"}
              </button>
              <button className="btn sm" disabled={!!busy} onClick={() => importDesign(d, "mp4")}>
                فيديو
              </button>
              {d.editUrl && (
                <a className="link" href={d.editUrl} target="_blank" rel="noreferrer">
                  تعديل
                </a>
              )}
            </div>
          </div>
        ))}
      </div>
      {!designs.length && !error && <p className="muted center small">لا توجد تصاميم.</p>}
      <button
        className="link danger"
        onClick={() => canvaLogout().then(() => setStatus({ ...status, connected: false }))}
      >
        فصل حساب Canva
      </button>
    </div>
  );
}
