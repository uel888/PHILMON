"use strict";

const REFRESH_MS = 15_000;
const REFRESH_TIMEOUT_MS = 8_000;

const els = {
  statusDot: document.getElementById("statusDot"),
  statusText: document.getElementById("statusText"),
  mTotal: document.getElementById("m-total"),
  mMindanao: document.getElementById("m-mindanao"),
  m24h: document.getElementById("m-24h"),
  mLast: document.getElementById("m-last"),
  mLastDetail: document.getElementById("m-last-detail"),
  mindanaoBadge: document.getElementById("mindanaoBadge"),
  eventsBody: document.getElementById("eventsBody"),
  cFetched: document.getElementById("c-fetched"),
  cQualifying: document.getElementById("c-qualifying"),
  cDispatched: document.getElementById("c-dispatched"),
  cDedup: document.getElementById("c-dedup"),
  cRejected: document.getElementById("c-rejected"),
  cErrors: document.getElementById("c-errors"),
  cDuration: document.getElementById("c-duration"),
  cFinished: document.getElementById("c-finished"),
  errorsBox: document.getElementById("errorsBox"),
  errorsList: document.getElementById("errorsList"),
  tabs: document.querySelectorAll(".tab"),
};

let activeTab = "all";
let inflight = false;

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

function formatCoord(lat, lng) {
  return `${lat.toFixed(3)}°, ${lng.toFixed(3)}°`;
}

function magClass(m) {
  if (m >= 7) return "mag mag-major";
  if (m >= 6) return "mag mag-strong";
  if (m >= 5.5) return "mag mag-moderate";
  return "mag mag-light";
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

function renderStats(stats) {
  els.mTotal.textContent = stats.totalProcessed.toLocaleString();
  els.mMindanao.textContent = stats.mindanaoCount.toLocaleString();
  els.m24h.textContent = stats.last24hCount.toLocaleString();
  els.mLast.textContent = stats.lastProcessedAt
    ? formatRelative(stats.lastProcessedAt)
    : "never";
  els.mLastDetail.textContent = stats.lastProcessedAt
    ? new Date(stats.lastProcessedAt).toISOString()
    : "awaiting first poll";
}

function renderLastCycle(payload) {
  const c = payload?.lastCycle;
  if (!c) {
    els.cFetched.textContent = "—";
    els.cQualifying.textContent = "—";
    els.cDispatched.textContent = "—";
    els.cDedup.textContent = "—";
    els.cRejected.textContent = "—";
    els.cErrors.textContent = "—";
    els.cDuration.textContent = "—";
    els.cFinished.textContent = "—";
    els.errorsBox.hidden = true;
    return;
  }
  els.cFetched.textContent = c.fetched;
  els.cQualifying.textContent = c.qualifying;
  els.cDispatched.textContent = c.dispatched;
  els.cDedup.textContent = c.skippedDuplicate;
  els.cRejected.textContent = c.rejectedByAllowlist;
  els.cErrors.textContent = c.errors.length;
  els.cDuration.textContent = `${c.durationMs} ms`;
  els.cFinished.textContent = new Date(c.finishedAt).toISOString();
  if (Array.isArray(c.errors) && c.errors.length > 0) {
    els.errorsList.textContent = c.errors.join("\n");
    els.errorsBox.hidden = false;
  } else {
    els.errorsBox.hidden = true;
  }
}

function renderEvents(events) {
  if (!Array.isArray(events) || events.length === 0) {
    els.eventsBody.innerHTML =
      '<tr><td colspan="6" class="empty">No qualifying events recorded yet. M≥5.0 earthquakes will appear here after the next cycle.</td></tr>';
    return;
  }
  const html = events
    .map((ev) => {
      const priority = ev.isMindanaoPriority
        ? '<span class="priority-badge">🚨 Mindanao</span>'
        : "";
      const rowCls = ev.isMindanaoPriority ? "row-priority" : "";
      const processed = new Date(ev.processedAt).toISOString().replace("T", " ").replace(".000Z", "Z");
      const link = ev.url
        ? `<a href="${escapeHtml(ev.url)}" target="_blank" rel="noopener">USGS ↗</a>`
        : "";
      return `
        <tr class="${rowCls}">
          <td><span class="${magClass(ev.magnitude)}">M${ev.magnitude.toFixed(1)}</span></td>
          <td>${escapeHtml(ev.place)}${priority ? " " + priority : ""}</td>
          <td>${ev.depth.toFixed(1)} km</td>
          <td>${formatCoord(ev.latitude, ev.longitude)}</td>
          <td>${escapeHtml(processed)}</td>
          <td>${link}</td>
        </tr>
      `;
    })
    .join("");
  els.eventsBody.innerHTML = html;
}

async function refresh() {
  if (inflight) return;
  inflight = true;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REFRESH_TIMEOUT_MS);

  try {
    const [stats, events, mindanaoEvents, lastCycle, mindanaoOnly] = await Promise.all([
      fetchJson("/api/stats", ctrl.signal),
      fetchJson("/api/events?limit=50", ctrl.signal),
      fetchJson("/api/events/mindanao?limit=50", ctrl.signal),
      fetchJson("/api/last-cycle", ctrl.signal),
      fetchJson("/api/events/mindanao?limit=500", ctrl.signal),
    ]);

    renderStats(stats);
    renderLastCycle(lastCycle);

    const list = activeTab === "mindanao" ? mindanaoEvents.events : events.events;
    renderEvents(list);

    els.mindanaoBadge.textContent = (mindanaoOnly.events || []).length;

    const hasErrors = (lastCycle?.lastCycle?.errors?.length ?? 0) > 0;
    const tooLongAgo =
      lastCycle?.lastCycle &&
      Date.now() - new Date(lastCycle.lastCycle.finishedAt).getTime() > 10 * 60 * 1000;
    if (hasErrors) setStatus("warn", "errors in last cycle");
    else if (tooLongAgo) setStatus("warn", "stale · no recent cycle");
    else setStatus("ok", "live · refreshing");
  } catch (err) {
    setStatus("err", `connection lost (${err.message})`);
  } finally {
    clearTimeout(timer);
    inflight = false;
  }
}

function bindTabs() {
  els.tabs.forEach((btn) => {
    btn.addEventListener("click", () => {
      els.tabs.forEach((b) => {
        b.classList.toggle("active", b === btn);
        b.setAttribute("aria-selected", b === btn ? "true" : "false");
      });
      activeTab = btn.dataset.tab || "all";
      refresh();
    });
  });
}

document.addEventListener("DOMContentLoaded", () => {
  bindTabs();
  refresh();
  setInterval(refresh, REFRESH_MS);
});
