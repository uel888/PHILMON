"use strict";

const REFRESH_MS = 15_000;
const REFRESH_TIMEOUT_MS = 9_000;
const TYPE_EMOJI = {
  earthquake: "🌍", typhoon: "🌀", volcano: "🌋", fire: "🔥",
  flood: "🌊", tsunami: "🌊", landslide: "⛰️", storm: "⛈️", other: "⚠️",
};

const els = {
  statusDot:        document.getElementById("statusDot"),
  statusText:       document.getElementById("statusText"),
  heroTotal:        document.getElementById("hero-total"),
  heroMindanao:     document.getElementById("hero-mindanao"),
  heroPhilippines:  document.getElementById("hero-philippines"),
  heroAsia:         document.getElementById("hero-asia"),
  eventsBody:       document.getElementById("eventsBody"),
  eventsTitle:      document.getElementById("events-title"),
  eventsSub:        document.getElementById("events-sub"),
  sourcesGrid:      document.getElementById("sourcesGrid"),
  cycleGrid:        document.getElementById("cycleGrid"),
  cycleSub:         document.getElementById("cycleSub"),
  errorsBox:        document.getElementById("errorsBox"),
  errorsList:       document.getElementById("errorsList"),
  chipsRegion:      document.querySelectorAll("[data-filter-region]"),
  chipsType:        document.querySelectorAll("[data-filter-type]"),
  typeCards:        document.querySelectorAll(".type-card"),
};

let state = {
  filterRegion: "all",
  filterType: "all",
  sources: [],
  lastEvents: [],
  inflight: false,
};

function escapeHtml(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatRelative(ms) {
  if (ms === null || ms === undefined) return "never";
  const delta = Date.now() - ms;
  if (delta < 0) return new Date(ms).toISOString();
  const sec = Math.round(delta / 1000);
  if (sec < 60) return `${sec}s ago`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.round(hr / 24);
  return `${day}d ago`;
}

function magClass(m, unit) {
  if (m === null || m === undefined) return "mag-pill muted";
  if (unit === "km/h") {
    if (m >= 185) return "mag-pill cat";
    if (m >= 118) return "mag-pill hi";
    if (m >= 89)  return "mag-pill mid";
    if (m >= 62)  return "mag-pill lo";
    return "mag-pill info";
  }
  // Magnitude (M)
  if (m >= 8) return "mag-pill cat";
  if (m >= 7) return "mag-pill hi";
  if (m >= 6) return "mag-pill mid";
  if (m >= 5.5) return "mag-pill lo";
  return "mag-pill info";
}

async function fetchJson(url, signal) {
  const res = await fetch(url, { signal, cache: "no-store" });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return res.json();
}

function setStatus(state, text) {
  els.statusDot.dataset.state = state;
  els.statusText.textContent = text;
}

function renderStats(s) {
  els.heroTotal.textContent       = (s.totalProcessed || 0).toLocaleString();
  els.heroMindanao.textContent    = (s.byRegion?.mindanao    || 0).toLocaleString();
  els.heroPhilippines.textContent = (s.byRegion?.philippines || 0).toLocaleString();
  els.heroAsia.textContent        = (s.byRegion?.asia        || 0).toLocaleString();
  const map = {
    earthquake: "t-earthquake", typhoon: "t-typhoon", volcano: "t-volcano",
    fire: "t-fire", flood: "t-flood", tsunami: "t-flood",
    landslide: "t-other", storm: "t-other", other: "t-other",
  };
  for (const [type, id] of Object.entries(map)) {
    const el = document.getElementById(id);
    if (el) el.textContent = (s.byType?.[type] || 0).toLocaleString();
  }
}

function renderSources(sources) {
  if (!sources || sources.length === 0) {
    els.sourcesGrid.innerHTML = '<p class="hint">No sources registered.</p>';
    return;
  }
  const html = sources.map((s) => `
    <div class="source-card">
      <h4><span class="ok-dot"></span>${escapeHtml(s.displayName)}</h4>
      <p>${escapeHtml(s.description)}</p>
      <div class="counts">
        <span>id: <strong class="mono">${escapeHtml(s.id)}</strong></span>
      </div>
    </div>
  `).join("");
  els.sourcesGrid.innerHTML = html;
}

function renderEvents(events) {
  if (!Array.isArray(events) || events.length === 0) {
    els.eventsBody.innerHTML =
      '<tr><td colspan="7" class="empty">No events match the current filters yet.</td></tr>';
    return;
  }
  const rows = events.map((ev) => {
    const sev = ev.severity || "advisory";
    const type = ev.type || "other";
    const region = ev.region || "global";
    const emoji = TYPE_EMOJI[type] || "⚠️";
    const mag = ev.magnitude;
    const magUnit = ev.magnitudeUnit || "";
    const magText = mag === null || mag === undefined
      ? '<span class="mag-pill muted">—</span>'
      : `<span class="${magClass(mag, magUnit)}">${escapeHtml(magUnit)}${(+mag).toFixed(1)}</span>`;
    const when = ev.occurredAt ? new Date(ev.occurredAt).toISOString().replace("T", " ").slice(0, 19) + "Z" : "—";
    const title = ev.url
      ? `<a href="${escapeHtml(ev.url)}" target="_blank" rel="noopener">${escapeHtml(ev.title)}</a>`
      : escapeHtml(ev.title);
    const desc = ev.description && ev.description !== ev.title
      ? `<span class="desc">${escapeHtml(ev.description.slice(0, 220))}${ev.description.length > 220 ? "…" : ""}</span>`
      : "";
    return `
      <tr>
        <td><span class="sev-pill sev-${escapeHtml(sev)}">${escapeHtml(sev)}</span></td>
        <td><span class="type-pill">${emoji} ${escapeHtml(type)}</span></td>
        <td><span class="region-pill region-${escapeHtml(region)}">${escapeHtml(region)}</span></td>
        <td>${magText}</td>
        <td class="event-title">${title}${desc}</td>
        <td><span class="mono">${escapeHtml(when)}</span></td>
        <td><span class="source-tag">${escapeHtml(ev.source)}</span></td>
      </tr>
    `;
  }).join("");
  els.eventsBody.innerHTML = rows;
}

function renderCycle(payload) {
  const c = payload?.lastCycle;
  if (!c) {
    els.cycleGrid.innerHTML = '<p class="hint">Awaiting first cycle.</p>';
    els.cycleSub.textContent = "—";
    els.errorsBox.hidden = true;
    return;
  }
  els.cycleSub.textContent = `${new Date(c.finishedAt).toISOString()} · ${c.durationMs} ms`;
  const totals = c.totals || {};
  const cards = [
    { k: "Fetched",     v: totals.fetched ?? 0 },
    { k: "Qualifying",  v: totals.qualifying ?? 0 },
    { k: "Dispatched",  v: totals.dispatched ?? 0 },
    { k: "Dedup hits",  v: totals.skippedDuplicate ?? 0 },
    { k: "Rejected",    v: totals.rejectedByAllowlist ?? 0 },
    { k: "Errors",      v: totals.errors ?? 0 },
  ];
  const sourceCards = (c.sources || []).map((s) => {
    const errs = (s.errors || []).length;
    return { k: `${s.source}`, v: `${s.qualifying} ✓ · ${errs} ✗` };
  });
  els.cycleGrid.innerHTML = cards.concat(sourceCards).map((c) => `
    <div class="kv"><span class="k">${escapeHtml(c.k)}</span><span class="v">${escapeHtml(c.v)}</span></div>
  `).join("");
  const allErrors = (c.sources || []).flatMap((s) =>
    (s.errors || []).map((e) => `[${s.source}] ${e}`),
  );
  if (allErrors.length > 0) {
    els.errorsList.textContent = allErrors.join("\n");
    els.errorsBox.hidden = false;
  } else {
    els.errorsBox.hidden = true;
  }
}

async function refresh() {
  if (state.inflight) return;
  state.inflight = true;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REFRESH_TIMEOUT_MS);
  try {
    const eventsQ = state.filterType === "all"
      ? "/api/events?limit=200"
      : `/api/events?type=${encodeURIComponent(state.filterType)}&limit=200`;
    const [stats, sources, events, lastCycle, health] = await Promise.all([
      fetchJson("/api/stats", ctrl.signal),
      fetchJson("/api/sources", ctrl.signal),
      fetchJson(eventsQ, ctrl.signal),
      fetchJson("/api/last-cycle", ctrl.signal),
      fetchJson("/api/health", ctrl.signal),
    ]);

    renderStats(stats);
    renderSources(sources.sources);
    state.lastEvents = events.events || [];

    let filtered = state.lastEvents;
    if (state.filterRegion !== "all") {
      filtered = filtered.filter((e) => e.region === state.filterRegion);
    }
    renderEvents(filtered.slice(0, 50));
    els.eventsSub.textContent = `showing ${Math.min(50, filtered.length)} of ${filtered.length} · auto-refresh 15 s · ${health.sourceCount} sources`;

    renderCycle(lastCycle);

    const hasErrors = (lastCycle?.lastCycle?.totals?.errors ?? 0) > 0;
    const stale = lastCycle?.lastCycle &&
      Date.now() - new Date(lastCycle.lastCycle.finishedAt).getTime() > 10 * 60 * 1000;
    if (hasErrors) setStatus("warn", "errors in last cycle");
    else if (stale) setStatus("warn", "stale · no recent cycle");
    else setStatus("ok", "live · refreshing");
  } catch (err) {
    setStatus("err", `connection lost (${err.message})`);
  } finally {
    clearTimeout(timer);
    state.inflight = false;
  }
}

function bindChips() {
  els.chipsRegion.forEach((c) => {
    c.addEventListener("click", () => {
      state.filterRegion = c.dataset.filterRegion;
      els.chipsRegion.forEach((b) => b.classList.toggle("active", b === c));
      refresh();
    });
  });
  els.chipsType.forEach((c) => {
    c.addEventListener("click", () => {
      state.filterType = c.dataset.filterType;
      els.chipsType.forEach((b) => b.classList.toggle("active", b === c));
      refresh();
    });
  });
  els.typeCards.forEach((c) => {
    c.addEventListener("click", () => {
      const t = c.dataset.type;
      if (!t) return;
      state.filterType = t;
      els.chipsType.forEach((b) => b.classList.toggle("active", b.dataset.filterType === t));
      refresh();
    });
  });
}

document.addEventListener("DOMContentLoaded", () => {
  bindChips();
  refresh();
  setInterval(refresh, REFRESH_MS);
});
