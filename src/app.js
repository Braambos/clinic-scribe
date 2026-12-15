import * as db from "./db.js";
import { getSettings, saveSettings, resetTemplate } from "./settings.js";
import { ChunkedRecorder } from "./recorder.js";
import { transcribe } from "./transcribe.js";
import { generateDoc, DOC_LABELS } from "./notes.js";
import { renderCostsView, sessionCost } from "./costs.js";

const $app = document.getElementById("app");
const esc = (s = "") =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmtTime = (ms) => {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};
const fmtDate = (iso) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function toast(msg, ms = 2500) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove("show"), ms);
}

// ---------- Recording state (survives view changes) ----------
let recorder = null;
let recordingSessionId = null;
let timerHandle = null;
const pending = new Map(); // sessionId -> number of chunks being transcribed

window.addEventListener("beforeunload", (e) => {
  if (recorder) {
    e.preventDefault();
    e.returnValue = "";
  }
});

function joinParts(session) {
  return Object.keys(session.transcriptParts || {})
    .map(Number)
    .sort((a, b) => a - b)
    .map((i) => session.transcriptParts[i])
    .filter(Boolean)
    .join("\n\n");
}

async function processChunk(chunk) {
  const { openaiKey } = getSettings();
  pending.set(chunk.sessionId, (pending.get(chunk.sessionId) || 0) + 1);
  refreshIfShowing(chunk.sessionId);
  try {
    const text = await transcribe(chunk.blob, openaiKey);
    const s = await db.getSession(chunk.sessionId);
    if (s) {
      s.transcriptParts = { ...(s.transcriptParts || {}), [chunk.index]: text };
      s.costs = s.costs || { transcribedMs: s.durationMs || 0 };
      s.costs.transcribedMs = (s.costs.transcribedMs || 0) + (chunk.durationMs || 0);
      if (!s.transcriptEdited) s.transcript = joinParts(s);
      s.transcribeError = "";
      await db.saveSession(s);
    }
    await db.deleteAudio(chunk.id); // audio is deleted as soon as it's transcribed
  } catch (err) {
    const s = await db.getSession(chunk.sessionId);
    if (s) {
      s.transcribeError = err.message;
      await db.saveSession(s);
    }
  } finally {
    pending.set(chunk.sessionId, pending.get(chunk.sessionId) - 1);
    refreshIfShowing(chunk.sessionId);
  }
}

async function retryPending(sessionId) {
  const chunks = await db.audioForSession(sessionId);
  for (const c of chunks) await processChunk(c);
}

function refreshIfShowing(sessionId) {
  if (location.hash === `#/s/${sessionId}`) renderSession(sessionId, { keepScroll: true });
}

// ---------- Router ----------
async function route() {
  const h = location.hash || "#/";
  clearInterval(timerHandle);
  if (h === "#/") return renderHome();
  if (h === "#/new") return renderNew();
  if (h === "#/settings") return renderSettings();
  if (h === "#/costs") return renderCosts();
  const m = h.match(/^#\/s\/(.+)$/);
  if (m) return renderSession(m[1]);
  location.hash = "#/";
}
window.addEventListener("hashchange", route);

function header(title, back) {
  return `<header class="bar">
    ${back ? `<a class="icon-btn" href="${back}" aria-label="Back">&larr;</a>` : `<span class="brand">●</span>`}
    <h1>${esc(title)}</h1>
    ${back ? "" : `<a class="icon-btn" href="#/costs" aria-label="Spending">£</a><a class="icon-btn" href="#/settings" aria-label="Settings">⚙</a>`}
  </header>`;
}

// ---------- Home ----------
async function renderHome() {
  const sessions = await db.listSessions();
  const cfg = getSettings();
  const needsSetup = !cfg.openaiKey || !cfg.anthropicKey;
  $app.innerHTML = `${header("Clinic Scribe")}
  <main>
    ${needsSetup ? `<div class="card warn">Add your API keys in <a href="#/settings">Settings</a> before your first session.</div>` : ""}
    ${recorder ? `<a class="card live" href="#/s/${recordingSessionId}">● Recording in progress, tap to return</a>` : ""}
    <a class="btn primary big" href="#/new">+ New session</a>
    <input id="q" class="search" type="search" placeholder="Search clients or notes">
    <ul class="list" id="list"></ul>
  </main>`;
  const draw = (q = "") => {
    const ql = q.toLowerCase();
    const items = sessions.filter(
      (s) => !ql || [s.clientName, s.type, s.docs?.note, s.transcript].join(" ").toLowerCase().includes(ql),
    );
    document.getElementById("list").innerHTML =
      items
        .map(
          (s) => `<li><a href="#/s/${s.id}">
        <div><strong>${esc(s.clientName || "Unnamed client")}</strong><span class="muted"> · ${esc(s.type)}</span></div>
        <div class="muted small">${fmtDate(s.createdAt)} ${s.docs?.note ? "· note ready" : ""} ${s.copiedAt ? "· copied to Cliniko" : ""}</div>
      </a></li>`,
        )
        .join("") || `<li class="muted empty">No sessions yet.</li>`;
  };
  draw();
  document.getElementById("q").addEventListener("input", (e) => draw(e.target.value));
}

// ---------- New session ----------
function renderNew() {
  $app.innerHTML = `${header("New session", "#/")}
  <main>
    <form id="f" class="stack">
      <label>Client name or initials<input name="clientName" autocomplete="off" required></label>
      <label>Session type
        <select name="type">
          <option>Initial assessment</option>
          <option>Follow-up treatment</option>
          <option>Dictated summary</option>
        </select>
      </label>
      <label class="check"><input type="checkbox" name="consent"> The client has agreed to this session being recorded and transcribed</label>
      <p class="muted small">For "Dictated summary" you record yourself after the session, so client consent isn't needed.</p>
      <button class="btn primary big" name="go" value="record">● Start recording</button>
      <button class="btn" name="go" value="type">Type notes instead</button>
    </form>
  </main>`;
  const f = document.getElementById("f");
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const mode = e.submitter?.value || "record";
    const fd = new FormData(f);
    const type = fd.get("type");
    const consent = fd.get("consent") === "on";
    if (mode === "record" && type !== "Dictated summary" && !consent) {
      toast("Please confirm the client has consented to recording.");
      return;
    }
    if (mode === "record" && recorder) {
      toast("A recording is already running.");
      return;
    }
    const s = await db.saveSession({
      id: db.uid(),
      createdAt: new Date().toISOString(),
      clientName: fd.get("clientName").trim(),
      type,
      consent: consent ? new Date().toISOString() : null,
      transcriptParts: {},
      transcript: "",
      typedNotes: "",
      docs: {},
      costs: { transcribedMs: 0, generations: [] },
    });
    if (mode === "record") await startRecording(s.id);
    location.hash = `#/s/${s.id}`;
  });
}

async function startRecording(sessionId) {
  if (!getSettings().openaiKey) {
    toast("Add your OpenAI key in Settings first.");
    return;
  }
  recorder = new ChunkedRecorder({
    onChunk: async (blob, index, durationMs) => {
      const chunk = { id: db.uid(), sessionId, index, blob, durationMs, createdAt: Date.now() };
      await db.putAudio(chunk); // kept until transcribed, so nothing is lost if the network drops
      processChunk(chunk);
    },
    onLevel: (lvl) => {
      const el = document.getElementById("level");
      if (el) el.style.transform = `scaleX(${0.05 + lvl * 0.95})`;
    },
  });
  try {
    await recorder.start();
    recordingSessionId = sessionId;
  } catch (err) {
    recorder = null;
    toast("Couldn't access the microphone: " + err.message, 4000);
  }
}

async function stopRecording() {
  const id = recordingSessionId;
  const ms = recorder.elapsed();
  recorder.stop();
  recorder = null;
  recordingSessionId = null;
  const s = await db.getSession(id);
  s.durationMs = (s.durationMs || 0) + ms;
  await db.saveSession(s);
}

// ---------- Session ----------
async function renderSession(id, { keepScroll } = {}) {
  const s = await db.getSession(id);
  if (!s) return (location.hash = "#/");
  const y = window.scrollY;
  const isRec = recordingSessionId === id && recorder;
  const busy = pending.get(id) || 0;
  const waitingChunks = (await db.audioForSession(id)).length;
  const active = s._activeDoc || "note";

  // Don't wipe text the user is editing while a background update arrives.
  const focused = document.activeElement;
  if (keepScroll && focused && focused.tagName === "TEXTAREA" && focused.dataset.session === id) {
    const st = document.getElementById("status");
    if (st) st.innerHTML = statusLine(s, busy, waitingChunks);
    return;
  }

  $app.innerHTML = `${header(s.clientName || "Session", "#/")}
  <main class="stack">
    <div class="muted small">${esc(s.type)} · ${fmtDate(s.createdAt)}${s.consent ? " · consent recorded" : ""}${costLabel(s)}</div>

    ${
      isRec
        ? `<section class="card rec">
        <div class="timer" id="timer">${fmtTime(recorder.elapsed())}</div>
        <div class="meter"><div id="level"></div></div>
        <div class="row">
          <button class="btn" id="pause">${recorder.state === "paused" ? "Resume" : "Pause"}</button>
          <button class="btn danger" id="stop">■ Stop</button>
        </div>
        <p class="muted small">Keep this screen open. The screen stays on while recording.</p>
      </section>`
        : `<div class="row">
          <button class="btn" id="record">${s.durationMs ? "● Record more" : "● Record"}</button>
        </div>`
    }

    <div id="status">${statusLine(s, busy, waitingChunks)}</div>

    <details ${s.transcript && !s.docs?.note ? "open" : ""}>
      <summary>Transcript ${s.transcript ? `(${s.transcript.split(/\s+/).length} words)` : ""}</summary>
      <textarea id="transcript" data-session="${id}" rows="10" placeholder="The transcript appears here as each part is processed.">${esc(s.transcript)}</textarea>
    </details>

    <details ${!s.durationMs ? "open" : ""}>
      <summary>Your typed notes (optional)</summary>
      <textarea id="typed" data-session="${id}" rows="5" placeholder="Anything to add: findings, techniques, things not said aloud…">${esc(s.typedNotes)}</textarea>
    </details>

    <div class="tabs">
      ${Object.entries(DOC_LABELS)
        .map(([k, v]) => `<button class="tab ${k === active ? "on" : ""}" data-doc="${k}">${v}${s.docs?.[k] ? " ✓" : ""}</button>`)
        .join("")}
    </div>

    <section class="card">
      <textarea id="doc" data-session="${id}" rows="18" placeholder="Tap Generate to write the ${DOC_LABELS[active].toLowerCase()}.">${esc(s.docs?.[active] || "")}</textarea>
      <div class="row wrap">
        <button class="btn primary" id="gen">${s.docs?.[active] ? "Regenerate" : "Generate"}</button>
        <button class="btn" id="copy" ${s.docs?.[active] ? "" : "disabled"}>${active === "note" ? "Copy for Cliniko" : "Copy"}</button>
        ${navigator.share ? `<button class="btn" id="share" ${s.docs?.[active] ? "" : "disabled"}>Share</button>` : ""}
      </div>
      ${active === "note" ? `<p class="muted small">Check the note, then paste it into the client's treatment note in Cliniko.</p>` : ""}
    </section>

    <button class="btn danger-outline" id="del">Delete session</button>
  </main>`;

  if (keepScroll) window.scrollTo(0, y);

  // Recording controls
  if (isRec) {
    timerHandle = setInterval(() => {
      const t = document.getElementById("timer");
      if (t && recorder) t.textContent = fmtTime(recorder.elapsed());
    }, 500);
    document.getElementById("pause").onclick = () => {
      recorder.state === "paused" ? recorder.resume() : recorder.pause();
      renderSession(id, { keepScroll: true });
    };
    document.getElementById("stop").onclick = async () => {
      await stopRecording();
      renderSession(id);
    };
  } else {
    document.getElementById("record").onclick = async () => {
      if (recorder) return toast("Another session is recording.");
      if (s.type !== "Dictated summary" && !s.consent) {
        if (!confirm("Has the client agreed to this session being recorded and transcribed?")) return;
        s.consent = new Date().toISOString();
        await db.saveSession(s);
      }
      await startRecording(id);
      renderSession(id);
    };
  }
  document.getElementById("retry")?.addEventListener("click", () => retryPending(id));

  // Editable fields save as you type
  const debounce = (fn) => {
    let t;
    return (...a) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...a), 400);
    };
  };
  const makeSaver = () =>
    debounce(async (apply) => {
      const cur = await db.getSession(id);
      apply(cur);
      await db.saveSession(cur);
    });
  const saveTranscript = makeSaver();
  const saveTyped = makeSaver();
  const saveDoc = makeSaver();
  document.getElementById("transcript").oninput = (e) =>
    saveTranscript((c) => {
      c.transcript = e.target.value;
      c.transcriptEdited = true;
    });
  document.getElementById("typed").oninput = (e) => saveTyped((c) => (c.typedNotes = e.target.value));
  document.getElementById("doc").oninput = (e) =>
    saveDoc((c) => {
      c.docs = { ...(c.docs || {}), [active]: e.target.value };
    });

  document.querySelectorAll(".tab").forEach((b) => {
    b.onclick = async () => {
      const cur = await db.getSession(id);
      cur._activeDoc = b.dataset.doc;
      await db.saveSession(cur);
      renderSession(id, { keepScroll: true });
    };
  });

  document.getElementById("gen").onclick = async (e) => {
    const btn = e.target;
    if (recorder && recordingSessionId === id) return toast("Stop the recording first.");
    if (pending.get(id)) return toast("Still transcribing, please wait a moment.");
    btn.disabled = true;
    btn.textContent = "Writing…";
    const ta = document.getElementById("doc");
    try {
      const cur = await db.getSession(id);
      const { text, usage } = await generateDoc({
        kind: active,
        session: cur,
        settings: getSettings(),
        onText: (snap) => (ta.value = snap),
      });
      const latest = await db.getSession(id);
      latest.docs = { ...(latest.docs || {}), [active]: text };
      latest.costs = latest.costs || { transcribedMs: latest.durationMs || 0 };
      latest.costs.generations = [...(latest.costs.generations || []), usage];
      await db.saveSession(latest);
      renderSession(id, { keepScroll: true });
    } catch (err) {
      toast(err.message, 5000);
      btn.disabled = false;
      btn.textContent = "Generate";
    }
  };

  const currentText = () => document.getElementById("doc").value;
  document.getElementById("copy").onclick = async () => {
    await navigator.clipboard.writeText(currentText());
    if (active === "note") {
      const cur = await db.getSession(id);
      cur.copiedAt = new Date().toISOString();
      await db.saveSession(cur);
    }
    toast(active === "note" ? "Copied. Paste it into the Cliniko treatment note." : "Copied");
  };
  document.getElementById("share")?.addEventListener("click", () =>
    navigator.share({ title: `${DOC_LABELS[active]}: ${s.clientName}`, text: currentText() }).catch(() => {}),
  );

  document.getElementById("del").onclick = async () => {
    if (!confirm("Delete this session, its transcript and all notes from this phone?")) return;
    if (recordingSessionId === id) await stopRecording();
    await db.deleteSession(id);
    location.hash = "#/";
  };
}

function statusLine(s, busy, waiting) {
  if (busy) return `<div class="card info">Transcribing ${busy} part${busy > 1 ? "s" : ""}…</div>`;
  if (waiting && s.transcribeError)
    return `<div class="card warn">${esc(s.transcribeError)}<br><button class="btn" id="retry">Retry transcription (${waiting} part${waiting > 1 ? "s" : ""})</button></div>`;
  if (waiting) return `<div class="card info">${waiting} part${waiting > 1 ? "s" : ""} waiting to transcribe. <button class="btn" id="retry">Transcribe now</button></div>`;
  return "";
}

// ---------- Spending ----------
function costLabel(s) {
  const c = sessionCost(s);
  if (!c.total) return "";
  const p = c.total * (Number(getSettings().usdToGbp) || 0.75) * 100;
  return ` · <a href="#/costs">cost ${p < 100 ? (p < 10 ? p.toFixed(1) : Math.round(p)) + "p" : "£" + (p / 100).toFixed(2)}</a>`;
}

let costPeriod = "month";
async function renderCosts() {
  renderCostsView({
    root: $app,
    sessions: await db.listSessions(),
    settings: getSettings(),
    headerHtml: header("Spending", "#/"),
    period: costPeriod,
    onPeriod: (p) => {
      costPeriod = p;
      renderCosts();
    },
  });
}

// ---------- Settings ----------
function renderSettings() {
  const c = getSettings();
  $app.innerHTML = `${header("Settings", "#/")}
  <main>
    <form id="f" class="stack">
      <h2>Your details</h2>
      <label>Your name (for emails and letters)<input name="therapistName" value="${esc(c.therapistName)}"></label>
      <label>Clinic name<input name="clinicName" value="${esc(c.clinicName)}"></label>

      <h2>API keys</h2>
      <p class="muted small">Stored only on this phone. Set a monthly spending limit on both accounts.</p>
      <label>OpenAI key (speech to text)<input name="openaiKey" type="password" autocomplete="off" value="${esc(c.openaiKey)}"></label>
      <label>Anthropic key (writing notes)<input name="anthropicKey" type="password" autocomplete="off" value="${esc(c.anthropicKey)}"></label>

      <h2>Note writing</h2>
      <label>Model
        <select name="noteModel">
          <option value="claude-opus-5-5" ${c.noteModel === "claude-opus-5-5" ? "selected" : ""}>Claude Opus 5.5 (best quality, about 7p per note)</option>
          <option value="claude-haiku-5-5" ${c.noteModel === "claude-haiku-5-5" ? "selected" : ""}>Claude Haiku 5.5 (cheapest, under 1p per note)</option>
        </select>
      </label>
      <label>Treatment note template<textarea name="template" rows="16">${esc(c.template)}</textarea></label>
      <button type="button" class="btn" id="resetTpl">Reset template to default</button>
      <label>Standing preferences (optional)<textarea name="extraInstructions" rows="3" placeholder="e.g. Always record pressure as light / medium / deep. Use 'client' not 'patient'.">${esc(c.extraInstructions)}</textarea></label>

      <button class="btn primary big">Save settings</button>

      <h2>Spending</h2>
      <a class="btn" href="#/costs">Open spending dashboard</a>
      <label>Exchange rate: $1 = £<input name="usdToGbp" type="number" step="0.01" min="0.1" max="2" value="${esc(c.usdToGbp)}"></label>

      <h2>Your data</h2>
      <p class="muted small">Notes are kept on this phone only. Audio is deleted once it has been transcribed.</p>
      <button type="button" class="btn" id="export">Export all notes (backup file)</button>
      <button type="button" class="btn danger-outline" id="wipe">Delete everything from this phone</button>
    </form>
  </main>`;
  const f = document.getElementById("f");
  f.onsubmit = (e) => {
    e.preventDefault();
    saveSettings(Object.fromEntries(new FormData(f)));
    toast("Saved");
    location.hash = "#/";
  };
  document.getElementById("resetTpl").onclick = () => {
    resetTemplate();
    renderSettings();
  };
  document.getElementById("export").onclick = async () => {
    const data = await db.exportAll();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `clinic-scribe-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  };
  document.getElementById("wipe").onclick = async () => {
    if (!confirm("Delete ALL sessions and notes from this phone? This cannot be undone.")) return;
    await db.wipeAll();
    toast("All data deleted");
  };
}

// ---------- Start ----------
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
// Resume any audio left untranscribed (e.g. phone lost signal last time)
(async () => {
  for (const s of await db.listSessions()) {
    const left = await db.audioForSession(s.id);
    if (left.length && navigator.onLine && getSettings().openaiKey) retryPending(s.id);
  }
})();
route();
