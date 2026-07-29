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
  btnRefresh:       document.getElementById("btnRefresh"),
  tickerTrack:      document.getElementById("tickerTrack"),
};

const state = {
  filterRegion: "all",
  filterType: "all",
  sources: [],
  lastEvents: [],
  inflight: false,
  map: null,
  markersLayer: null,
  mindanaoBox: null,
  markerIndex: new Map(),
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

function magClass(m, unit) {
  if (m === null || m === undefined) return "mag-pill muted";
  if (unit === "km/h") {
    if (m >= 185) return "mag-pill cat";
    if (m >= 118) return "mag-pill hi";
    if (m >= 89)  return "mag-pill mid";
    if (m >= 62)  return "mag-pill lo";
    return "mag-pill info";
  }
  if (m >= 8) return "mag-pill cat";
  if (m >= 7) return "mag-pill hi";
  if (m >= 6) return "mag-pill mid";
  if (m >= 5.5) return "mag-pill lo";
  return "mag-pill info";
}

function severityToClass(sev) {
  switch ((sev || "advisory").toLowerCase()) {
    case "catastrophic": return "cat";
    case "critical":     return "crit";
    case "warning":      return "warn";
    case "advisory":     return "adv";
    default:             return "inf";
  }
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
  els.sourcesGrid.innerHTML = sources.map((s) => `
    <div class="source-card">
      <h4><span class="ok-dot"></span>${escapeHtml(s.displayName)}</h4>
      <p>${escapeHtml(s.description)}</p>
      <div class="counts">
        <span>id: <strong class="mono">${escapeHtml(s.id)}</strong></span>
      </div>
    </div>
  `).join("");
}

function renderTicker(events) {
  const top = (events || []).slice(0, 10);
  if (top.length === 0) {
    els.tickerTrack.innerHTML = '<span class="ticker-empty">Awaiting first event…</span>';
    return;
  }
  els.tickerTrack.innerHTML = top.map((e) => {
    const cls = severityToClass(e.severity);
    const emoji = TYPE_EMOJI[e.type] || "⚠️";
    const mindaaoCls = e.region === "mindanao" ? " mindanao" : "";
    return `<span class="ticker-item${mindaaoCls}">
      <span class="sev sev-${cls}"></span>
      <span class="type">${emoji} ${escapeHtml(e.severity)}</span>
      <span class="title">${escapeHtml(e.title.slice(0, 80))}</span>
    </span>`;
  }).join("");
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
  const dur = new Date(c.finishedAt).getTime() - new Date(c.startedAt).getTime();
  els.cycleSub.textContent = `${new Date(c.finishedAt).toISOString()} · ${dur} ms`;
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

function applyMapFilters() {
  if (!state.map) return;
  const filtered = filterEvents(state.lastEvents);
  const visibleIds = new Set(filtered.map((e) => e.id));
  for (const [id, m] of state.markerIndex.entries()) {
    if (visibleIds.has(id)) {
      if (!state.map.hasLayer(m)) m.addTo(state.markersLayer);
    } else {
      state.markersLayer.removeLayer(m);
    }
  }
  // Ticker is unaffected by region/type filter (it shows the global feed).
}

function filterEvents(events) {
  let out = events || [];
  if (state.filterRegion !== "all") {
    out = out.filter((e) => e.region === state.filterRegion);
  }
  if (state.filterType !== "all") {
    out = out.filter((e) => e.type === state.filterType);
  }
  return out;
}

function renderMap(events) {
  if (!window.L || !state.map) return;
  const L = window.L;
  // Add new markers
  for (const ev of events) {
    if (typeof ev.latitude !== "number" || typeof ev.longitude !== "number") continue;
    if (state.markerIndex.has(ev.id)) continue;
    const sevCls = severityToClass(ev.severity);
    const mindaao = ev.region === "mindanao" ? " mindanao" : "";
    const icon = L.divIcon({
      className: "",
      html: `<div class="event-marker ${sevCls}${mindaao}" title="${escapeHtml(ev.severity)}"></div>`,
      iconSize: [14, 14],
      iconAnchor: [7, 7],
    });
    const marker = L.marker([ev.latitude, ev.longitude], { icon });
    const popup = `
      <div class="popup-title">${TYPE_EMOJI[ev.type] || "⚠️"} ${escapeHtml(ev.title)}</div>
      <div class="popup-meta">
        <div><b>Severity:</b> ${escapeHtml(ev.severity)}</div>
        <div><b>Type:</b> ${escapeHtml(ev.type)} · <b>Region:</b> ${escapeHtml(ev.region)}</div>
        ${ev.magnitude !== null ? `<div><b>Magnitude:</b> ${escapeHtml(ev.magnitudeUnit || "")}${ev.magnitude.toFixed(1)}</div>` : ""}
        ${ev.url ? `<div><a href="${escapeHtml(ev.url)}" target="_blank" rel="noopener">Source ↗</a></div>` : ""}
      </div>`;
    marker.bindPopup(popup);
    state.markerIndex.set(ev.id, marker);
  }
  // Remove markers that are no longer in the dataset
  for (const [id, m] of state.markerIndex.entries()) {
    if (!events.find((e) => e.id === id)) {
      state.markersLayer.removeLayer(m);
      state.markerIndex.delete(id);
    }
  }
  applyMapFilters();
}

function initMap() {
  if (!window.L) return;
  const L = window.L;
  const map = L.map("map", {
    center: [12, 122],         // roughly the Philippines
    zoom: 3,
    minZoom: 2,
    maxZoom: 10,
    worldCopyJump: true,
    preferCanvas: true,
    zoomControl: true,
    attributionControl: true,
  });
  L.tileLayer(
    "https://cartodb-basemaps-{s}.global.ssl.fastly.net/dark_all/{z}/{x}/{y}.png",
    {
      attribution: "© OpenStreetMap, © CARTO",
      maxZoom: 19,
      subdomains: "abcd",
    },
  ).addTo(map);

  // Mindanao bbox highlight (5°–10°N, 121.5°–126.8°E)
  state.mindanaoBox = L.rectangle(
    [[5.0, 121.5], [10.0, 126.8]],
    {
      color: "#ff3b5c",
      weight: 2,
      dashArray: "6 4",
      fillOpacity: 0.06,
      interactive: false,
    },
  ).addTo(map);

  state.markersLayer = L.layerGroup().addTo(map);
  state.map = map;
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

    const filtered = filterEvents(state.lastEvents);
    renderEvents(filtered.slice(0, 50));
    els.eventsSub.textContent = `showing ${Math.min(50, filtered.length)} of ${filtered.length} · auto-refresh 15 s · ${health.sourceCount} sources`;

    // Ticker and map use the full feed (unfiltered), so the world stays alive.
    renderTicker(state.lastEvents);
    renderMap(state.lastEvents);

    renderCycle(lastCycle);

    state.mode = health.mode ?? "live";
    const hasErrors = (lastCycle?.lastCycle?.totals?.errors ?? 0) > 0;
    const stale = lastCycle?.lastCycle &&
      Date.now() - new Date(lastCycle.lastCycle.finishedAt).getTime() > 10 * 60 * 1000;
    if (state.mode === "sample") setStatus("warn", "sample mode · configure TURSO_* for live data");
    else if (hasErrors) setStatus("warn", "errors in last cycle");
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
      applyMapFilters();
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
  if (els.btnRefresh) {
    els.btnRefresh.addEventListener("click", () => refresh());
  }
}

document.addEventListener("DOMContentLoaded", () => {
  bindChips();
  refresh();
  // Initialize map once Leaflet is loaded
  if (window.L) {
    initMap();
    refresh(); // re-render once map is ready
  } else {
    const wait = setInterval(() => {
      if (window.L) { clearInterval(wait); initMap(); refresh(); }
    }, 100);
  }
  setInterval(refresh, REFRESH_MS);
});
