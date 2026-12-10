import { useCallback, useEffect, useRef, useState } from "react";
import { beatGrid, snapToBeats } from "./beats.ts";
import { deleteAsset, getProject, listAssets, putAsset, putProject } from "./db.ts";
import { Player } from "./engine.ts";
import { download, makeAsset } from "./media.ts";
import { AssistantPanel, AudioPanel, CanvaPanel, MediaPanel, type Plan } from "./panels.tsx";
import { MAX_SECONDS, PRESETS, SAFE, STATUS_LABEL, fmtTime, newScene, presetOf, totalDuration, uid, type Asset, type AssetKind, type Project, type Rights, type Scene } from "./types.ts";

type Tab = "media" | "audio" | "ai" | "canva";
const TABS: [Tab, string][] = [
  ["media", "الوسائط"],
  ["audio", "الصوت"],
  ["ai", "مساعد Claude"],
  ["canva", "Canva"],
];

export function Editor({ id, onBack }: { id: string; onBack: () => void }) {
  const [project, setProject] = useState<Project | null>(null);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [missing, setMissing] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [tab, setTab] = useState<Tab>("media");
  const [busy, setBusy] = useState("");
  const [toast, setToast] = useState("");
  const [exportOpen, setExportOpen] = useState(false);
  const [safe, setSafe] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const playerRef = useRef<Player | null>(null);

  useEffect(() => {
    void (async () => {
      const p = await getProject(id);
      if (!p) return setMissing(true);
      setAssets((await listAssets(id)).sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0)));
      setProject(p);
    })();
  }, [id]);

  const ready = Boolean(project);
  useEffect(() => {
    if (!ready || !canvasRef.current) return;
    const player = new Player(canvasRef.current);
    player.onTick = setTime;
    player.onState = setPlaying;
    playerRef.current = player;
    return () => player.dispose();
  }, [ready]);

  useEffect(() => {
    if (project) void playerRef.current?.load(project, assets);
  }, [project, assets]);

  // Autosave, with the first scene's thumbnail as the project cover.
  useEffect(() => {
    if (!project) return;
    const h = setTimeout(() => {
      const first = project.scenes.find((s) => s.assetId)?.assetId;
      void putProject({ ...project, thumb: assets.find((a) => a.id === first)?.thumb });
    }, 400);
    return () => clearTimeout(h);
  }, [project, assets]);

  useEffect(() => {
    if (!toast) return;
    const h = setTimeout(() => setToast(""), 4500);
    return () => clearTimeout(h);
  }, [toast]);

  const update = useCallback((fn: (p: Project) => Project) => setProject((p) => (p ? { ...fn(p), updatedAt: Date.now() } : p)), []);
  const patchScene = (sid: string, patch: Partial<Scene>) => update((p) => ({ ...p, scenes: p.scenes.map((s) => (s.id === sid ? { ...s, ...patch } : s)) }));

  const togglePlay = useCallback(() => {
    const pl = playerRef.current;
    if (pl) pl.playing ? pl.pause() : void pl.play();
  }, []);

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.code !== "Space" || /INPUT|TEXTAREA|SELECT|BUTTON/.test(t.tagName)) return;
      e.preventDefault();
      togglePlay();
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [togglePlay]);

  async function importBlobs(items: { blob: Blob; name: string }[], source: Asset["source"], forceKind?: AssetKind, rights?: Rights): Promise<Asset[]> {
    const added: Asset[] = [];
    setBusy("جارٍ تجهيز الملفات…");
    try {
      for (const it of items) {
        try {
          const a = await makeAsset(id, it.blob, it.name, source, forceKind, rights);
          await putAsset(a);
          added.push(a);
        } catch (e) {
          setToast((e as Error).message);
        }
      }
      setAssets((prev) => [...prev, ...added]);
    } finally {
      setBusy("");
    }
    return added;
  }

  const addScene = (a: Asset) => {
    const sc = newScene(a.id, a.kind === "video" ? Math.min(a.duration ?? 5, 60) : 3);
    update((p) => ({ ...p, scenes: [...p.scenes, sc] }));
    setSel(sc.id);
  };

  async function removeAsset(a: Asset) {
    if (!confirm(`حذف «${a.name}» من المشروع؟ ستُحذف المشاهد والمقاطع الصوتية التي تستخدمه.`)) return;
    await deleteAsset(a.id);
    setAssets((prev) => prev.filter((x) => x.id !== a.id));
    update((p) => ({ ...p, scenes: p.scenes.filter((s) => s.assetId !== a.id), audio: p.audio.filter((t) => t.assetId !== a.id) }));
  }

  function applyPlan(plan: Plan, sync: boolean) {
    update((p) => {
      const audio = plan.audio.map((t) => ({ id: uid(), fadeOut: t.role === "music", ...t }));
      const scenes = plan.scenes.map((s) => {
        const old = p.scenes.find((o) => o.assetId === s.assetId);
        return newScene(s.assetId, s.duration, { ...s, videoStart: old?.videoStart ?? 0, muted: old?.muted ?? false });
      });
      const grid = sync ? beatGrid({ ...p, audio }, assets) : null;
      return {
        ...p,
        scenes: grid ? snapToBeats(scenes, grid) : scenes,
        audio,
        caption: plan.caption || p.caption,
        hashtags: plan.hashtags.length ? plan.hashtags : p.hashtags,
      };
    });
    setSel(null);
    playerRef.current?.seek(0);
  }

  if (missing)
    return (
      <div className="empty full">
        <p>هذا المشروع غير موجود.</p>
        <button className="btn" onClick={onBack}>
          العودة للمشاريع
        </button>
      </div>
    );
  if (!project) return <div className="empty full muted">جارٍ التحميل…</div>;

  const total = totalDuration(project);
  const vertical = project.height / project.width > 1.7;
  const scene = project.scenes.find((s) => s.id === sel) ?? null;
  const sceneIdx = scene ? project.scenes.indexOf(scene) : -1;
  const assetOf = (aid: string | null) => assets.find((a) => a.id === aid);

  const move = (dir: -1 | 1) =>
    update((p) => {
      const j = sceneIdx + dir;
      if (j < 0 || j >= p.scenes.length) return p;
      const scenes = [...p.scenes];
      [scenes[sceneIdx], scenes[j]] = [scenes[j], scenes[sceneIdx]];
      return { ...p, scenes };
    });

  const seekToScene = (sid: string) => {
    let t = 0;
    for (const s of project.scenes) {
      if (s.id === sid) break;
      t += s.duration;
    }
    playerRef.current?.seek(t + 0.5);
  };

  return (
    <div className="editor">
      <header className="bar">
        <button className="btn ghost" onClick={onBack}>
          → المشاريع
        </button>
        <input className="input title" value={project.name} onChange={(e) => update((p) => ({ ...p, name: e.target.value }))} aria-label="اسم المشروع" />
        <select
          className="input"
          value={project.presetId}
          onChange={(e) => {
            const pr = presetOf(e.target.value);
            update((p) => ({ ...p, presetId: pr.id, width: pr.width, height: pr.height }));
          }}
        >
          {PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label} ({p.ratio})
            </option>
          ))}
        </select>
        <select className="input" value={project.status} onChange={(e) => update((p) => ({ ...p, status: e.target.value as Project["status"] }))}>
          {Object.entries(STATUS_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <span className="spacer" />
        {busy && <span className="muted small">{busy}</span>}
        <button className="btn primary" onClick={() => setExportOpen(true)}>
          تصدير
        </button>
      </header>

      <aside className="side">
        <nav className="tabs">
          {TABS.map(([k, label]) => (
            <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>
              {label}
            </button>
          ))}
        </nav>
        <div className="side-body">
          {tab === "media" && (
            <MediaPanel
              assets={assets}
              ratio={project.width / project.height}
              onUpload={(files) => importBlobs(files.map((f) => ({ blob: f, name: f.name })), "upload")}
              onImport={(items, rights) => importBlobs(items, "upload", undefined, rights)}
              onAdd={addScene}
              onDelete={removeAsset}
            />
          )}
          {tab === "audio" && (
            <AudioPanel
              project={project}
              assets={assets}
              time={time}
              update={update}
              onImport={(items, source, rights) => importBlobs(items, source, "audio", rights)}
              onDelete={removeAsset}
            />
          )}
          {tab === "ai" && <AssistantPanel project={project} assets={assets} onApply={applyPlan} />}
          {tab === "canva" && <CanvaPanel project={project} onImport={(items) => importBlobs(items, "canva")} />}
        </div>
      </aside>

      <main className="stage">
        <div className="canvas-wrap">
          <div className="frame" style={{ "--ar": project.width / project.height } as React.CSSProperties}>
            <canvas ref={canvasRef} />
            {safe && vertical && (
              <>
                <div className="safe" style={{ top: 0, left: 0, right: 0, height: `${SAFE.top * 100}%` }}>شريط المنصة العلوي</div>
                <div className="safe" style={{ bottom: 0, left: 0, right: 0, height: `${SAFE.bottom * 100}%` }}>الوصف واسم الحساب</div>
                <div className="safe" style={{ top: "38%", bottom: `${SAFE.bottom * 100}%`, right: 0, width: `${SAFE.side * 100}%` }}>أزرار</div>
              </>
            )}
          </div>
          {!project.scenes.length && (
            <div className="canvas-hint">
              ارفع صورك ومقاطعك من «الوسائط» ثم اضغط عليها لإضافتها،
              <br />
              أو اطلب من «مساعد Claude» أن يبني المقطع لك.
            </div>
          )}
        </div>
        <div className="transport" dir="ltr">
          <button className="btn round" onClick={togglePlay} disabled={!project.scenes.length} aria-label={playing ? "إيقاف" : "تشغيل"}>
            {playing ? "❚❚" : "▶"}
          </button>
          <span className="mono">{fmtTime(time)}</span>
          <input
            type="range"
            className="scrub"
            min={0}
            max={total || 1}
            step={0.01}
            value={time}
            onChange={(e) => playerRef.current?.seek(+e.target.value)}
            aria-label="موضع التشغيل"
          />
          <span className="mono muted">{fmtTime(total)}</span>
          {vertical && (
            <button className={`btn sm toggle ${safe ? "on" : ""}`} onClick={() => setSafe(!safe)} aria-pressed={safe}>
              المناطق الآمنة
            </button>
          )}
        </div>
      </main>

      <aside className="inspector">
        {scene ? (
          <SceneInspector
            scene={scene}
            asset={assetOf(scene.assetId)}
            index={sceneIdx}
            count={project.scenes.length}
            patch={(patch) => patchScene(scene.id, patch)}
            onMove={move}
            onDuplicate={() =>
              update((p) => {
                const scenes = [...p.scenes];
                scenes.splice(sceneIdx + 1, 0, { ...scene, id: uid() });
                return { ...p, scenes };
              })
            }
            onDelete={() => {
              update((p) => ({ ...p, scenes: p.scenes.filter((s) => s.id !== scene.id) }));
              setSel(null);
            }}
            onApplyAll={() => update((p) => ({ ...p, scenes: p.scenes.map((s) => ({ ...s, duration: scene.duration, transition: scene.transition, motion: scene.motion })) }))}
          />
        ) : (
          <div className="muted pad">
            <h3>خصائص المشهد</h3>
            <p>اختر مشهداً من الشريط الزمني لتعديل مدته ونصّه وحركته وانتقاله.</p>
            <p className="small">مفتاح المسافة: تشغيل / إيقاف.</p>
          </div>
        )}
      </aside>

      <footer className="timeline" dir="ltr">
        {project.audio.length > 0 && total > 0 && (
          <div className="audio-rows">
            {project.audio.map((t) => {
              const a = assetOf(t.assetId);
              const len = t.loop ? total - t.start : Math.min(a?.duration ?? 0, total - t.start);
              return (
                <div key={t.id} className="audio-row">
                  <div className={`audio-bar ${t.role}`} style={{ left: `${(t.start / total) * 100}%`, width: `${Math.max(0, (len / total) * 100)}%` }}>
                    <span dir="auto">
                      {t.role === "music" ? "♪" : "🎙"} {a?.name ?? "ملف محذوف"}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <div className="scenes">
          {project.scenes.map((s, i) => {
            const a = assetOf(s.assetId);
            return (
              <button
                key={s.id}
                className={`scene ${s.id === sel ? "on" : ""}`}
                style={{ width: Math.max(92, Math.min(260, s.duration * 44)) }}
                onClick={() => {
                  setSel(s.id);
                  seekToScene(s.id);
                }}
              >
                {a?.thumb ? <img src={a.thumb} alt="" /> : <i style={{ background: s.bg }} />}
                <span className="scene-n">{i + 1}</span>
                <span className="scene-d">{s.duration.toFixed(1)}s</span>
                {s.text && (
                  <span className="scene-t" dir="auto">
                    {s.text}
                  </span>
                )}
              </button>
            );
          })}
          <button
            className="scene add"
            onClick={() => {
              const sc = newScene(null, 2.5, { text: "اكتب نصّك هنا", textPos: "center", bg: "#16181f" });
              update((p) => ({ ...p, scenes: [...p.scenes, sc] }));
              setSel(sc.id);
            }}
          >
            + بطاقة نص
          </button>
        </div>
      </footer>

      {exportOpen && (
        <ExportDialog project={project} assets={assets} player={playerRef.current!} update={update} onClose={() => setExportOpen(false)} onToast={setToast} />
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

function SceneInspector(props: {
  scene: Scene;
  asset?: Asset;
  index: number;
  count: number;
  patch: (p: Partial<Scene>) => void;
  onMove: (d: -1 | 1) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onApplyAll: () => void;
}) {
  const { scene: s, asset, patch } = props;
  return (
    <div className="pad form">
      <h3>
        المشهد {props.index + 1} <span className="muted small">{asset?.name ?? (s.assetId ? "ملف محذوف" : "بطاقة نص")}</span>
      </h3>
      <div className="row">
        <button className="btn sm" disabled={props.index === 0} onClick={() => props.onMove(-1)}>
          تقديم
        </button>
        <button className="btn sm" disabled={props.index === props.count - 1} onClick={() => props.onMove(1)}>
          تأخير
        </button>
        <button className="btn sm" onClick={props.onDuplicate}>
          تكرار
        </button>
        <button className="btn sm danger" onClick={props.onDelete}>
          حذف
        </button>
      </div>
      <label className="field">
        <span>المدة (ثانية)</span>
        <input className="input" type="number" min={0.3} max={120} step={0.1} value={s.duration} onChange={(e) => patch({ duration: Math.max(0.3, +e.target.value || 0.3) })} />
      </label>
      {asset?.kind === "video" && (
        <>
          <label className="field">
            <span>بداية القص من الفيديو (ثانية)</span>
            <input
              className="input"
              type="number"
              min={0}
              max={Math.max(0, (asset.duration ?? 0) - 0.3)}
              step={0.1}
              value={s.videoStart}
              onChange={(e) => patch({ videoStart: Math.max(0, +e.target.value || 0) })}
            />
          </label>
          <label className="check">
            <input type="checkbox" checked={s.muted} onChange={(e) => patch({ muted: e.target.checked })} /> كتم صوت الفيديو
          </label>
        </>
      )}
      <div className="two">
        <label className="field">
          <span>الانتقال</span>
          <select className="input" value={s.transition} onChange={(e) => patch({ transition: e.target.value as Scene["transition"] })}>
            <option value="cut">قطع مباشر</option>
            <option value="fade">تلاشٍ</option>
            <option value="slide">انزلاق</option>
            <option value="zoom">تكبير</option>
          </select>
        </label>
        <label className="field">
          <span>الحركة</span>
          <select className="input" value={s.motion} onChange={(e) => patch({ motion: e.target.value as Scene["motion"] })}>
            <option value="none">ثابت</option>
            <option value="zoomIn">تقريب بطيء</option>
            <option value="zoomOut">تبعيد بطيء</option>
            <option value="panLeft">تحريك لليسار</option>
            <option value="panRight">تحريك لليمين</option>
          </select>
        </label>
      </div>
      <div className="two">
        <label className="field">
          <span>الملاءمة</span>
          <select className="input" value={s.fit} onChange={(e) => patch({ fit: e.target.value as Scene["fit"] })}>
            <option value="cover">ملء الإطار</option>
            <option value="contain">إظهار كامل</option>
          </select>
        </label>
        <label className="field">
          <span>لون الخلفية</span>
          <input className="input color" type="color" value={s.bg} onChange={(e) => patch({ bg: e.target.value })} />
        </label>
      </div>
      <label className="field">
        <span>النص على الشاشة</span>
        <textarea className="input" rows={3} dir="auto" value={s.text} onChange={(e) => patch({ text: e.target.value })} placeholder="اختياري" />
      </label>
      <div className="two">
        <label className="field">
          <span>موضع النص</span>
          <select className="input" value={s.textPos} onChange={(e) => patch({ textPos: e.target.value as Scene["textPos"] })}>
            <option value="top">أعلى</option>
            <option value="center">وسط</option>
            <option value="bottom">أسفل</option>
          </select>
        </label>
        <label className="field">
          <span>حجم النص</span>
          <select className="input" value={s.textSize} onChange={(e) => patch({ textSize: e.target.value as Scene["textSize"] })}>
            <option value="s">صغير</option>
            <option value="m">متوسط</option>
            <option value="l">كبير</option>
          </select>
        </label>
      </div>
      <div className="two">
        <label className="field">
          <span>لون النص</span>
          <input className="input color" type="color" value={s.textColor} onChange={(e) => patch({ textColor: e.target.value })} />
        </label>
        <label className="check">
          <input type="checkbox" checked={s.textBg} onChange={(e) => patch({ textBg: e.target.checked })} /> خلفية داكنة للنص
        </label>
      </div>
      <button className="btn sm" onClick={props.onApplyAll}>
        طبّق المدة والانتقال والحركة على كل المشاهد
      </button>
    </div>
  );
}

function ExportDialog(props: { project: Project; assets: Asset[]; player: Player; update: (fn: (p: Project) => Project) => void; onClose: () => void; onToast: (m: string) => void }) {
  const { project, player } = props;
  const [progress, setProgress] = useState<number | null>(null);
  const [done, setDone] = useState("");
  const [error, setError] = useState("");
  const abortRef = useRef<AbortController | null>(null);
  const preset = presetOf(project.presetId);
  const total = totalDuration(project);
  const base = `${project.name.replace(/[\\/:*?"<>|]/g, "-")}-${preset.id}`;
  const usedIds = [...project.audio.map((t) => t.assetId), ...project.scenes.map((s) => s.assetId)];
  const credits = [...new Set(usedIds.map((id) => props.assets.find((a) => a.id === id)?.rights?.credit).filter(Boolean))];
  const post = [project.caption, project.hashtags.join(" "), credits.join("\n")].filter(Boolean).join("\n\n");

  async function exportVideo() {
    setError("");
    setDone("");
    setProgress(0);
    abortRef.current = new AbortController();
    try {
      const { blob, ext } = await player.exportVideo(setProgress, abortRef.current.signal);
      download(blob, `${base}.${ext}`);
      setDone(`تم حفظ ${base}.${ext} (${(blob.size / 1024 / 1024).toFixed(1)} م.ب)`);
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError((e as Error).message);
    } finally {
      setProgress(null);
    }
  }

  const maxS = MAX_SECONDS[project.presetId];
  const unlicensed = project.audio.filter((t) => !props.assets.find((a) => a.id === t.assetId)?.rights).length;
  const edgeText = project.height / project.width > 1.7 && project.scenes.some((s) => s.text.trim() && s.textPos === "top" && s.textSize === "l");
  const checks: [boolean, string][] = [
    [project.scenes.length > 0, project.scenes.length ? `${project.scenes.length} مشهد، ${fmtTime(total)}` : "لا توجد مشاهد بعد"],
    [!maxS || total <= maxS, maxS ? (total <= maxS ? `المدة ضمن حد ${preset.label} (${maxS / 60} د)` : `المدة تتجاوز حد ${preset.label} (${maxS / 60} د)`) : "لا يوجد حد مدة لهذا المقاس"],
    [unlicensed === 0, unlicensed ? `${unlicensed} مسار صوتي بلا إقرار حقوق` : project.audio.length ? "إقرار حقوق محفوظ لكل المسارات الصوتية" : "لا توجد مسارات صوتية"],
    [!edgeText, edgeText ? "نص كبير في الأعلى قد يغطيه شريط المنصة — فعّل «المناطق الآمنة» للتحقق" : "النصوص داخل المناطق الآمنة"],
  ];
  const atOwnRisk = project.audio.filter((t) => props.assets.find((a) => a.id === t.assetId)?.rights?.kind === "self").length;
  if (atOwnRisk) checks.push([false, `${atOwnRisk} مسار من يوتيوب على مسؤوليتك: قد تكتمه المنصة أو تحذف المقطع (لا يمنع التصدير)`]);
  const blocked = !project.scenes.length || unlicensed > 0;
  const exporting = progress !== null;
  return (
    <div className="overlay" onClick={() => !exporting && props.onClose()}>
      <div className="dialog" onClick={(e) => e.stopPropagation()}>
        <h2>تصدير «{project.name}»</h2>
        <p className="muted small">
          {preset.label} · {project.width}×{project.height} · {fmtTime(total)}
        </p>

        {exporting ? (
          <>
            <div className="progress">
              <i style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
            <p className="small">
              جارٍ التصدير {Math.round(progress * 100)}%… يُرمَّز المقطع إطاراً بإطار، فلا تغلق هذه الصفحة حتى ينتهي.
            </p>
            <div className="row end">
              <button className="btn" onClick={() => abortRef.current?.abort()}>
                إلغاء التصدير
              </button>
            </div>
          </>
        ) : (
          <>
            <ul className="checks">
              {checks.map(([ok, label]) => (
                <li key={label} className={ok ? "" : "bad"}>
                  {label}
                </li>
              ))}
            </ul>
            <div className="row">
              <button className="btn primary" disabled={blocked} onClick={exportVideo}>
                تصدير فيديو
              </button>
              <button
                className="btn"
                disabled={!project.scenes.length}
                onClick={async () => {
                  download(await player.snapshot(), `${base}.png`);
                  setDone(`تم حفظ ${base}.png من اللقطة الحالية`);
                }}
              >
                تصدير اللقطة الحالية كصورة
              </button>
            </div>
            {done && <p className="ok small">{done}</p>}
            {error && <p className="err small">{error}</p>}
            <label className="field">
              <span>وصف المنشور</span>
              <textarea className="input" rows={4} dir="auto" value={project.caption} onChange={(e) => props.update((p) => ({ ...p, caption: e.target.value }))} placeholder="اكتبه أو اطلبه من مساعد Claude" />
            </label>
            <label className="field">
              <span>الهاشتاقات</span>
              <input
                className="input"
                dir="auto"
                value={project.hashtags.join(" ")}
                onChange={(e) => props.update((p) => ({ ...p, hashtags: e.target.value.split(/\s+/).filter(Boolean) }))}
              />
            </label>
            {credits.length > 0 && (
              <p className="note small" dir="auto">
                نسبة الموسيقى والصور (تُنسخ مع الوصف، وهي شرط الترخيص):
                <br />
                {credits.join(" · ")}
              </p>
            )}
            <div className="row end">
              <button
                className="btn"
                disabled={!post}
                onClick={() => navigator.clipboard.writeText(post).then(() => props.onToast("نُسخ الوصف والهاشتاقات"))}
              >
                نسخ الوصف
              </button>
              <button className="btn" onClick={props.onClose}>
                إغلاق
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
