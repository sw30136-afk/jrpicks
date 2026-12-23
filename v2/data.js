// Site root resolved from this module URL (.../v2/data.js) so the app works at / and at a subpath like /jrpicks/
export const SITE_ROOT = new URL("../", import.meta.url).href;
const asset = (p) => new URL(p, SITE_ROOT).href;

// JrPickz v2 Data Loader: manifest, board JSON, search logs, defenders, graceful fallback, midnight ET reload
export function etYmd(offsetDays = 0) {
  const now = new Date(Date.now() + offsetDays * 86400000);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const m = Object.fromEntries(parts.map(p => [p.type, p.value]));
  return `${m.year}${m.month}${m.day}`;
}

export function fmtYmdShort(ymd) {
  if (!ymd || ymd.length !== 8) return ymd || "";
  const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const mo = parseInt(ymd.slice(4, 6), 10) - 1;
  const da = parseInt(ymd.slice(6, 8), 10);
  return `${months[mo] || ""} ${da}`;
}

const boardCache = new Map();
let manifestCache = null;
let searchCache = null;
let defCache = null;

export async function loadManifest() {
  if (manifestCache) return manifestCache;
  const r = await fetch(asset(`manifest.json?t=${Date.now()}`, { cache: "no-store" }));
  if (!r.ok) throw new Error(`manifest HTTP ${r.status}`);
  manifestCache = await r.json();
  return manifestCache;
}

export async function loadBoard(ymd) {
  if (boardCache.has(ymd)) return boardCache.get(ymd);
  const r = await fetch(asset(`v2/board_${ymd}.json?t=${Date.now()}`, { cache: "no-store" }));
  if (!r.ok) throw new Error(`board_${ymd} HTTP ${r.status}`);
  const j = await r.json();
  boardCache.set(ymd, j);
  return j;
}

export async function loadSearchData() {
  if (searchCache) return searchCache;
  const r = await fetch(asset(`search/data.json?t=${Math.floor(Date.now() / 60000)}`, { cache: "no-store" }));
  if (!r.ok) throw new Error(`search/data.json HTTP ${r.status}`);
  searchCache = await r.json();
  return searchCache;
}

export async function loadDefenders() {
  if (defCache) return defCache;
  try {
    const r = await fetch(asset(`v2/defenders.json?t=${Math.floor(Date.now() / 60000)}`, { cache: "no-store" }));
    if (r.ok) defCache = await r.json();
  } catch (_) {}
  return defCache || { by_team: {}, by_pid: {}, weakest: {}, wo_by_team: {} };
}

export async function loadInitialDay(requestedDay = "today") {
  const m = await loadManifest();
  const today = etYmd(0);
  const tomorrow = etYmd(1);
  const avail = (m.v2_dates || []).slice().sort();
  let target = requestedDay === "tomorrow" ? tomorrow : today;
  let fallbackMsg = "";

  if (!avail.includes(target)) {
    if (requestedDay === "tomorrow") {
      return { manifest: m, today, tomorrow, avail, date: target, board: null, fallbackMsg: `Tomorrow's board (${fmtYmdShort(tomorrow)}) posts with the 10 PM ET rebuild.` };
    }
    const latest = avail[avail.length - 1];
    if (latest) {
      fallbackMsg = `Showing ${fmtYmdShort(latest)} board — ${fmtYmdShort(today)} rebuild pending.`;
      target = latest;
    } else {
      return { manifest: m, today, tomorrow, avail, date: target, board: null, fallbackMsg: "No board staged yet." };
    }
  }
  const board = await loadBoard(target);
  return { manifest: m, today, tomorrow, avail, date: target, board, fallbackMsg };
}

export function startMidnightWatcher() {
  let cur = etYmd(0);
  setInterval(() => {
    const now = etYmd(0);
    if (now !== cur) {
      cur = now;
      location.reload();
    }
  }, 60000);
}

const SAVED_KEY = "jrpicks_v2_saved_v1";
export function loadSaved() {
  try {
    const a = JSON.parse(localStorage.getItem(SAVED_KEY) || "[]");
    return Array.isArray(a) ? a : [];
  } catch (_) {
    return [];
  }
}
export function persistSaved(list) {
  try { localStorage.setItem(SAVED_KEY, JSON.stringify(list)); } catch (_) {}
}
