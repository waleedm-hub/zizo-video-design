import { useEffect, useMemo, useState } from "react";
import { deleteProject, duplicateProject, listProjects, putProject } from "./db.ts";
import { getStatus, type Status } from "./api.ts";
import { Editor } from "./Editor.tsx";
import { Settings } from "./Settings.tsx";
import { PRESETS, STATUS_LABEL, fmtTime, presetOf, totalDuration, uid, type Project } from "./types.ts";

type Workspace = { id: string; name: string };

function loadWorkspaces(): Workspace[] {
  try {
    const list = JSON.parse(localStorage.getItem("zizo.workspaces") || "[]") as Workspace[];
    if (list.length) return list;
  } catch {
    /* fall through to the default */
  }
  return [{ id: "default", name: "مساحتي" }];
}

const routeId = () => (location.hash === "#settings" ? "settings" : (/^#\/p\/([\w-]+)$/.exec(location.hash)?.[1] ?? null));

export function App() {
  const [id, setId] = useState(routeId);
  useEffect(() => {
    const on = () => setId(routeId());
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  if (id === "settings") return <Settings />;
  return id ? <Editor key={id} id={id} onBack={() => (location.hash = "")} /> : <Home />;
}

function Home() {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("all");
  const [creating, setCreating] = useState(false);
  const [links, setLinks] = useState<Status | null>(null);
  useEffect(() => void getStatus().then(setLinks, () => {}), []);
  const [workspaces, setWorkspaces] = useState(loadWorkspaces);
  const [wsId, setWsId] = useState(() => localStorage.getItem("zizo.workspace") || "default");
  const [newWs, setNewWs] = useState<string | null>(null);
  const [campaign, setCampaign] = useState("");
  const [name, setName] = useState("");
  const [presetId, setPresetId] = useState(PRESETS[0].id);

  const refresh = () => listProjects().then((p) => setProjects(p.sort((a, b) => b.updatedAt - a.updatedAt)));
  useEffect(() => void refresh(), []);

  const ws = workspaces.find((w) => w.id === wsId) ?? workspaces[0];
  useEffect(() => {
    localStorage.setItem("zizo.workspaces", JSON.stringify(workspaces));
    localStorage.setItem("zizo.workspace", ws.id);
  }, [workspaces, ws.id]);

  const inWs = useMemo(() => (projects ?? []).filter((p) => (p.workspaceId ?? "default") === ws.id), [projects, ws.id]);
  const campaigns = useMemo(() => [...new Set(inWs.map((p) => p.campaign).filter(Boolean))], [inWs]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return inWs.filter((p) => (filter === "all" || p.presetId === filter) && `${p.name} ${p.campaign ?? ""}`.toLowerCase().includes(needle));
  }, [inWs, q, filter]);

  async function create() {
    const preset = presetOf(presetId);
    const now = Date.now();
    const p: Project = {
      id: uid(),
      workspaceId: ws.id,
      campaign: campaign.trim(),
      name: name.trim() || "مشروع جديد",
      presetId: preset.id,
      width: preset.width,
      height: preset.height,
      scenes: [],
      audio: [],
      caption: "",
      hashtags: [],
      status: "draft",
      createdAt: now,
      updatedAt: now,
    };
    await putProject(p);
    location.hash = `#/p/${p.id}`;
  }

  return (
    <div className="home">
      <header className="home-head">
        <div>
          <h1>استوديو زيزو</h1>
          <p className="muted">صمّم مقاطعك وصورك لتيك توك وإنستقرام ويوتيوب، بمساعدة Claude و Canva.</p>
        </div>
        <div className="row">
          <a className="btn" href="#settings">
            ⚙ الإعدادات والربط
          </a>
          <button className="btn primary" onClick={() => setCreating(true)}>
            + مشروع جديد
          </button>
        </div>
      </header>

      {links && links.claude.source === "none" && (
        <a className="setup-banner" href="#settings">
          <b>خطوة واحدة لتفعيل المساعد الذكي</b>
          <span>اربط Claude ليبني لك المقاطع من وصفك. بقية الاستوديو يعمل الآن بدونه.</span>
          <span className="btn sm primary">اربط الآن</span>
        </a>
      )}

      <div className="home-tools">
        <div className="row">
          <span className="muted small">مساحة العمل</span>
          <select className="input" value={ws.id} onChange={(e) => setWsId(e.target.value)} aria-label="مساحة العمل">
            {workspaces.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
          {newWs === null ? (
            <button className="link" onClick={() => setNewWs("")}>
              + مساحة جديدة
            </button>
          ) : (
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                if (!newWs.trim()) return setNewWs(null);
                const w = { id: uid(), name: newWs.trim() };
                setWorkspaces([...workspaces, w]);
                setWsId(w.id);
                setNewWs(null);
              }}
            >
              <input className="input" autoFocus placeholder="اسم المساحة، مثل: عملاء المكتب" value={newWs} onChange={(e) => setNewWs(e.target.value)} />
              <button className="btn sm primary">إضافة</button>
              <button type="button" className="link" onClick={() => setNewWs(null)}>
                إلغاء
              </button>
            </form>
          )}
        </div>
        <input className="input" placeholder="ابحث باسم المشروع أو الحملة…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="chips">
          <button className={`chip ${filter === "all" ? "on" : ""}`} onClick={() => setFilter("all")}>
            الكل
          </button>
          {PRESETS.map((p) => (
            <button key={p.id} className={`chip ${filter === p.id ? "on" : ""}`} onClick={() => setFilter(p.id)}>
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {projects && !shown.length && (
        <div className="empty">
          <p>{inWs.length ? "لا توجد مشاريع مطابقة." : `لا توجد مشاريع في «${ws.name}» بعد. ابدأ بمشروعك الأول.`}</p>
          {!inWs.length && (
            <button className="btn primary" onClick={() => setCreating(true)}>
              + مشروع جديد
            </button>
          )}
        </div>
      )}

      <div className="grid">
        {shown.map((p) => (
          <article key={p.id} className="card">
            <a className="card-thumb" href={`#/p/${p.id}`} style={{ aspectRatio: `${p.width}/${p.height}` }}>
              {p.thumb ? <img src={p.thumb} alt="" /> : <span className="muted">فارغ</span>}
            </a>
            <div className="card-body">
              <a href={`#/p/${p.id}`} className="card-title">
                {p.name}
              </a>
              <div className="muted small">
                {p.campaign ? `${p.campaign} · ` : ""}
                {presetOf(p.presetId).label} · {p.scenes.length} مشهد · {fmtTime(totalDuration(p))}
              </div>
              <div className="card-foot">
                <span className={`badge ${p.status}`}>{STATUS_LABEL[p.status]}</span>
                <span className="spacer" />
                <button className="link" onClick={() => duplicateProject(p.id).then(refresh)}>
                  نسخ
                </button>
                <button
                  className="link danger"
                  onClick={() => confirm(`حذف «${p.name}» نهائياً مع كل ملفاته؟`) && deleteProject(p.id).then(refresh)}
                >
                  حذف
                </button>
              </div>
            </div>
          </article>
        ))}
      </div>

      {creating && (
        <div className="overlay" onClick={() => setCreating(false)}>
          <form
            className="dialog"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            <h2>مشروع جديد</h2>
            <label className="field">
              <span>اسم المشروع</span>
              <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="مثال: إعلان العيد" />
            </label>
            <label className="field">
              <span>الحملة أو السلسلة (اختياري)</span>
              <input className="input" list="campaigns" value={campaign} onChange={(e) => setCampaign(e.target.value)} placeholder="مثال: رمضان ٢٠٢٧" />
              <datalist id="campaigns">
                {campaigns.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </label>
            <div className="field">
              <span>المنصة والمقاس</span>
              <div className="preset-grid">
                {PRESETS.map((p) => (
                  <button type="button" key={p.id} className={`preset ${presetId === p.id ? "on" : ""}`} onClick={() => setPresetId(p.id)}>
                    <i style={{ aspectRatio: `${p.width}/${p.height}` }} />
                    <b>{p.label}</b>
                    <small>
                      {p.ratio} · {p.width}×{p.height}
                    </small>
                  </button>
                ))}
              </div>
            </div>
            <div className="row end">
              <button type="button" className="btn" onClick={() => setCreating(false)}>
                إلغاء
              </button>
              <button className="btn primary">إنشاء</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
