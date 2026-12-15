// Spending: prices, per-session cost calculation and the dashboard view.

// Published API prices in US dollars. Update here if the providers change them.
export const TRANSCRIBE_USD_PER_MIN = 0.003; // OpenAI gpt-4o-mini-transcribe
const MODEL_USD_PER_MTOK = {
  // [input, output] per million tokens
  "claude-opus-5-5": [4, 20],
  "claude-opus-5": [5, 25],
  "claude-opus-4-8": [5, 25],
  "claude-sonnet-5-5": [2, 10],
  "claude-sonnet-5": [2, 10],
  "claude-haiku-5-5": [0.1, 0.5],
};
const DOC_NAMES = { note: "Treatment note", aftercare: "Aftercare email", exercises: "Exercise sheet", letter: "GP / referral letter" };

function priceFor(model) {
  const key = Object.keys(MODEL_USD_PER_MTOK).find((k) => model?.startsWith(k));
  return MODEL_USD_PER_MTOK[key] || MODEL_USD_PER_MTOK["claude-opus-5-5"];
}

export function usageUsd(u) {
  const [inp, out] = priceFor(u.model);
  return (u.inputTokens * inp + u.outputTokens * out) / 1e6;
}

// Cost of one session in USD, split into transcription and writing.
export function sessionCost(s) {
  const c = s.costs || {};
  // Sessions from before tracking: estimate transcription from the recording length.
  const transcribeMs = c.transcribedMs ?? (s.durationMs || 0);
  const transcribe = (transcribeMs / 60000) * TRANSCRIBE_USD_PER_MIN;
  const gens = c.generations || [];
  const writing = gens.reduce((sum, u) => sum + usageUsd(u), 0);
  const untracked = !c.generations && Object.values(s.docs || {}).some(Boolean);
  return { transcribe, writing, total: transcribe + writing, generations: gens, minutes: transcribeMs / 60000, untracked };
}

const esc = (s = "") =>
  String(s).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

export function renderCostsView({ root, sessions, settings, headerHtml, period = "month", onPeriod }) {
  const rate = Number(settings.usdToGbp) || 0.75;
  const money = (usd) => {
    const p = usd * rate * 100; // pence
    if (p === 0) return "0p";
    return p < 100 ? `${p < 10 ? p.toFixed(1) : Math.round(p)}p` : `£${(p / 100).toFixed(2)}`;
  };

  const now = new Date();
  const inPeriod = (s) => {
    const d = new Date(s.createdAt);
    if (period === "month") return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
    if (period === "30d") return now - d <= 30 * 864e5;
    return true;
  };
  const rows = sessions
    .filter(inPeriod)
    .map((s) => ({ s, c: sessionCost(s) }))
    .filter((r) => r.c.total > 0 || r.s.docs?.note);
  const total = rows.reduce((a, r) => a + r.c.total, 0);
  const tTotal = rows.reduce((a, r) => a + r.c.transcribe, 0);
  const wTotal = rows.reduce((a, r) => a + r.c.writing, 0);
  const avg = rows.length ? total / rows.length : 0;
  const anyUntracked = rows.some((r) => r.c.untracked);

  const periodBtn = (id, label) =>
    `<button class="tab ${period === id ? "on" : ""}" data-period="${id}">${label}</button>`;

  root.innerHTML = `${headerHtml}
  <main class="stack viz-root">
    <div class="tabs">${periodBtn("month", "This month")}${periodBtn("30d", "Last 30 days")}${periodBtn("all", "All time")}</div>

    <div class="tiles">
      <div class="tile"><div class="tile-label">Average per session</div><div class="tile-value">${money(avg)}</div></div>
      <div class="tile"><div class="tile-label">Total spent</div><div class="tile-value">${money(total)}</div></div>
      <div class="tile"><div class="tile-label">Sessions</div><div class="tile-value">${rows.length}</div></div>
    </div>

    ${
      rows.length
        ? `<section class="card">
      <div class="chart-head">
        <h3>Cost per session</h3>
        <div class="legend">
          <span><i class="sw s1"></i>Transcription ${money(tTotal)}</span>
          <span><i class="sw s2"></i>Note writing ${money(wTotal)}</span>
        </div>
      </div>
      <div class="chart" id="chart"></div>
      <div class="viz-tip" id="tip" role="status"><span class="muted">Tap a bar to see that session.</span></div>
    </section>

    <section class="card">
      <h3>Sessions</h3>
      <table class="cost-table">
        <thead><tr><th>Session</th><th class="num">Audio</th><th class="num">Writing</th><th class="num">Total</th></tr></thead>
        <tbody>
        ${rows
          .map(
            ({ s, c }) => `<tr>
          <td><a href="#/s/${s.id}">${esc(s.clientName || "Unnamed")}</a><div class="muted small">${new Date(s.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} · ${Math.round(c.minutes)} min${c.generations.length > 1 ? ` · written ${c.generations.length}×` : ""}</div></td>
          <td class="num">${money(c.transcribe)}</td>
          <td class="num">${c.untracked && !c.writing ? "n/a" : money(c.writing)}</td>
          <td class="num"><strong>${money(c.total)}</strong></td>
        </tr>`,
          )
          .join("")}
        </tbody>
      </table>
    </section>`
        : `<p class="muted empty">No sessions in this period yet.</p>`
    }

    <p class="muted small">Estimates from each service's published prices, converted at $1 = £${rate} (change in Settings).
    "Writing" includes every time you tap Generate or Regenerate.
    ${anyUntracked ? "Notes written before this dashboard was added show n/a for writing." : ""}
    Your exact bills are on platform.openai.com and platform.claude.com.</p>
  </main>`;

  root.querySelectorAll("[data-period]").forEach((b) => (b.onclick = () => onPeriod(b.dataset.period)));
  if (rows.length) drawChart(rows.slice().reverse(), money, esc);
}

// Stacked bars, one per session (oldest left). Transcription at the base, writing on top.
function drawChart(rows, money, esc) {
  const el = document.getElementById("chart");
  const tip = document.getElementById("tip");
  const shown = rows.slice(-30);
  const W = el.clientWidth || 340;
  const H = 180;
  const pad = { l: 40, r: 6, t: 8, b: 22 };
  const max = Math.max(...shown.map((r) => r.c.total), 0.0001);
  // Nice top value for the axis
  const step = niceStep(max / 3);
  const top = Math.ceil(max / step) * step;
  const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - v / top);
  const slot = (W - pad.l - pad.r) / shown.length;
  const bw = Math.max(4, Math.min(28, slot * 0.6));
  const gridVals = [0, step, step * 2, step * 3].filter((v) => v <= top + 1e-9);

  const bars = shown
    .map(({ c }, i) => {
      const x = pad.l + slot * i + (slot - bw) / 2;
      const y0 = y(0);
      const y1 = y(c.transcribe);
      const y2 = y(c.total);
      const gap = c.transcribe > 0 && c.writing > 0 ? 2 : 0; // 2px surface gap between segments
      const seg1 = c.transcribe > 0 ? `<path class="s1" d="${roundTop(x, y1, bw, y0 - y1, c.writing > 0 ? 0 : 4)}"/>` : "";
      const seg2 = c.writing > 0 ? `<path class="s2" d="${roundTop(x, y2, bw, Math.max(0, y1 - y2 - gap), 4)}"/>` : "";
      return `<g>${seg1}${seg2}<rect class="hit" data-i="${i}" x="${pad.l + slot * i}" y="${pad.t}" width="${slot}" height="${H - pad.t - pad.b}"/></g>`;
    })
    .join("");

  el.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="Cost per session bar chart; the same figures are in the table below.">
    ${gridVals
      .map(
        (v) => `<line class="grid" x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}"/>
      <text class="axis" x="${pad.l - 6}" y="${y(v) + 4}" text-anchor="end">${money(v)}</text>`,
      )
      .join("")}
    ${bars}
    <text class="axis" x="${pad.l}" y="${H - 6}">older</text>
    <text class="axis" x="${W - pad.r}" y="${H - 6}" text-anchor="end">latest</text>
  </svg>`;

  const show = (i) => {
    const { s, c } = shown[i];
    tip.innerHTML = `<strong>${esc(s.clientName || "Unnamed")}</strong> · ${new Date(s.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}${Math.round(c.minutes) ? ` · ${Math.round(c.minutes)} min` : ""}<br>
      <i class="sw s1"></i>Transcription ${money(c.transcribe)} · <i class="sw s2"></i>Writing ${c.untracked && !c.writing ? "n/a" : money(c.writing)} · Total <strong>${money(c.total)}</strong>`;
    el.querySelectorAll("g").forEach((g, j) => g.classList.toggle("dim", j !== i));
  };
  const hide = () => {
    tip.innerHTML = `<span class="muted">Tap a bar to see that session.</span>`;
    el.querySelectorAll("g").forEach((g) => g.classList.remove("dim"));
  };
  el.querySelectorAll(".hit").forEach((h) => {
    h.addEventListener("pointerenter", (e) => show(+h.dataset.i));
    h.addEventListener("pointerdown", (e) => show(+h.dataset.i));
  });
  el.addEventListener("pointerleave", hide);
}

function niceStep(v) {
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

// Rectangle with only the top corners rounded (data end), square at the baseline.
function roundTop(x, yTop, w, h, r) {
  if (h <= 0) return "";
  r = Math.min(r, w / 2, h);
  return `M${x},${yTop + h}V${yTop + r}Q${x},${yTop} ${x + r},${yTop}H${x + w - r}Q${x + w},${yTop} ${x + w},${yTop + r}V${yTop + h}Z`;
}

export { DOC_NAMES };
