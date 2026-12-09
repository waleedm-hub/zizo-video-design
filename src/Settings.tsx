import { useEffect, useState } from "react";
import { HOSTED, canvaLogout, getStatus, saveSettings, testClaude, type Status } from "./api.ts";

type Note = { ok: boolean; text: string } | null;

function CopyRow({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="copy-row">
      <code dir="ltr">{value}</code>
      <button
        type="button"
        className="btn sm"
        onClick={() =>
          navigator.clipboard.writeText(value).then(() => {
            setDone(true);
            setTimeout(() => setDone(false), 1500);
          })
        }
      >
        {done ? "نُسخ ✓" : "نسخ"}
      </button>
    </div>
  );
}

export function Settings() {
  const [status, setStatus] = useState<Status | null>(null);
  const [loadError, setLoadError] = useState("");
  useEffect(() => {
    getStatus()
      .then(setStatus)
      .catch((e) => setLoadError(e.message));
  }, []);

  return (
    <div className="home settings">
      <header className="home-head">
        <div>
          <h1>الإعدادات والربط</h1>
          <p className="muted">اربط حساباتك مرة واحدة من هنا. لا حاجة لتعديل أي ملف.</p>
        </div>
        <a className="btn" href="#">
          → المشاريع
        </a>
      </header>
      {loadError && <p className="err">{loadError}</p>}
      {status && (
        <>
          <ClaudeCard status={status} onStatus={setStatus} />
          <CanvaCard status={status} onStatus={setStatus} />
        </>
      )}
    </div>
  );
}

function ClaudeCard({ status, onStatus }: { status: Status; onStatus: (s: Status) => void }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const { source, hint } = status.claude;

  async function run(save: boolean) {
    setBusy(true);
    setNote(null);
    try {
      if (save) {
        onStatus(await saveSettings({ anthropicKey: key }));
        setKey("");
      }
      const r = await testClaude();
      setNote({ ok: true, text: `الاتصال يعمل. النموذج المستخدم: ${r.model}` });
    } catch (e) {
      setNote({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="set-card">
      <div className="set-head">
        <h2>Claude</h2>
        <span className={`badge ${source === "none" ? "" : "approved"}`}>
          {source === "saved" ? `مفتاح محفوظ ${hint}` : source === "env" ? "مربوط من إعدادات الجهاز" : "غير مربوط"}
        </span>
      </div>
      <p className="muted small">المساعد الذي يبني المقطع من وصفك، ويحلّل المقطع المرجعي، ويكتب الوصف والهاشتاقات.</p>
      <ol className="steps">
        <li>
          افتح{" "}
          <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noreferrer">
            صفحة مفاتيح Claude
          </a>{" "}
          وأنشئ مفتاحاً جديداً (يبدأ بـ <code dir="ltr">sk-ant-</code>). الاستخدام يُحاسَب على حسابك هناك.
        </li>
        <li>الصقه هنا واضغط «حفظ واختبار».</li>
      </ol>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          void run(true);
        }}
      >
        <input
          className="input grow"
          type="password"
          dir="ltr"
          autoComplete="off"
          placeholder={source === "saved" ? "الصق مفتاحاً جديداً لاستبدال المحفوظ" : "sk-ant-…"}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          aria-label="مفتاح Claude"
        />
        <button className="btn primary" disabled={busy || !key.trim()}>
          {busy ? "…" : "حفظ واختبار"}
        </button>
      </form>
      <div className="row">
        <button className="btn sm" disabled={busy} onClick={() => run(false)}>
          اختبار الاتصال الحالي
        </button>
        {source === "saved" && (
          <button
            className="link danger"
            onClick={async () => {
              onStatus(await saveSettings({ anthropicKey: "" }));
              setNote(null);
            }}
          >
            حذف المفتاح المحفوظ
          </button>
        )}
      </div>
      {note && <p className={`small ${note.ok ? "ok" : "err"}`}>{note.text}</p>}
      <p className="note small">
        {HOSTED
          ? "في هذه النسخة المنشورة يُحفظ المفتاح في متصفحك أنت فقط وتُرسل الطلبات منه مباشرة إلى Claude. لا تضعه على جهاز مشترك، واحذفه من هنا متى شئت."
          : "المفتاح يُحفظ في ملف على جهازك فقط، ولا يُعرض في الواجهة بعد حفظه."}
      </p>
    </section>
  );
}

function CanvaCard({ status, onStatus }: { status: Status; onStatus: (s: Status) => void }) {
  const canva = status.canva;
  const [id, setId] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!canva)
    return (
      <section className="set-card">
        <div className="set-head">
          <h2>Canva</h2>
          <span className="badge">غير متاح هنا</span>
        </div>
        <p className="small">
          ربط Canva يحتاج سراً لا يصح وضعه في صفحة منشورة، فهو يعمل في النسخة المحلية من التطبيق فقط. هنا: صدّر تصميمك من Canva كصورة أو فيديو وارفعه من تبويب
          «الوسائط».
        </p>
      </section>
    );

  return (
    <section className="set-card">
      <div className="set-head">
        <h2>Canva</h2>
        <span className={`badge ${canva.connected ? "approved" : canva.configured ? "review" : ""}`}>
          {canva.connected ? "الحساب مربوط" : canva.configured ? "جاهز للربط" : "غير مربوط"}
        </span>
      </div>
      <p className="muted small">تصفّح تصاميمك في Canva واستوردها إلى المشروع كصور أو مقاطع بضغطة.</p>

      {canva.connected ? (
        <div className="row">
          <span className="ok small">كل شيء جاهز. افتح أي مشروع ثم تبويب «Canva».</span>
          <button className="link danger" onClick={() => canvaLogout().then(getStatus).then(onStatus)}>
            فصل الحساب
          </button>
        </div>
      ) : (
        <>
          <p className="small">Canva يشترط أن يسجّل كل تطبيق نفسه لديه مرة واحدة. تأخذ دقيقتين:</p>
          <ol className="steps">
            <li>
              افتح{" "}
              <a href="https://www.canva.com/developers/integrations" target="_blank" rel="noreferrer">
                صفحة تكاملات Canva
              </a>{" "}
              واضغط Create an integration، واختر Private.
            </li>
            <li>
              في Scopes فعّل القراءة (Read) لكلٍّ من <code>design:meta</code> و <code>design:content</code>.
            </li>
            <li>
              في Authentication أضف هذا العنوان في خانة Authorized redirects:
              <CopyRow value={canva.redirect} />
            </li>
            <li>انسخ Client ID، واضغط Generate secret وانسخه، ثم الصقهما هنا:</li>
          </ol>
          <form
            className="form"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError("");
              try {
                // Only what was typed is sent, so a saved Client ID stays when just the secret is pasted.
                onStatus(await saveSettings({ ...(id.trim() ? { canvaClientId: id } : {}), ...(secret.trim() ? { canvaClientSecret: secret } : {}) }));
                setId("");
                setSecret("");
              } catch (err) {
                setError((err as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <div className="two">
              <input className="input" dir="ltr" autoComplete="off" placeholder={canva.clientId ? `${canva.clientId} (محفوظ)` : "Client ID"} value={id} onChange={(e) => setId(e.target.value)} aria-label="Canva Client ID" />
              <input
                className="input"
                type="password"
                dir="ltr"
                autoComplete="off"
                placeholder={canva.configured ? "Client secret (محفوظ)" : "Client secret"}
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                aria-label="Canva Client secret"
              />
            </div>
            <div className="row">
              <button className="btn" disabled={busy || (!id.trim() && !secret.trim())}>
                حفظ
              </button>
              <a className={`btn primary ${canva.configured ? "" : "disabled"}`} href={canva.configured ? "/api/canva/login?return=%23settings" : undefined} aria-disabled={!canva.configured}>
                ربط حساب Canva
              </a>
            </div>
          </form>
          {error && <p className="err small">{error}</p>}
          {location.hostname !== "127.0.0.1" && (
            <p className="note small">
              قبل الربط افتح التطبيق من <code dir="ltr">http://127.0.0.1:{location.port}</code> (Canva لا يقبل localhost)، حتى تجد مشاريعك بعد العودة.
            </p>
          )}
        </>
      )}
    </section>
  );
}
