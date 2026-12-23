// JrPickz v2 Engine: normalization, query parser, fuzzy/similar-name search, 10k sim, grading & odds math
export const NORM_TM = {
  SA: "SAS", GS: "GSW", NO: "NOP", NY: "NYK", UTAH: "UTA", WSH: "WAS", PHO: "PHX", BRK: "BKN", CHO: "CHA",
};
export const ntm = (t) => NORM_TM[(t || "").toUpperCase().trim()] || (t || "").toUpperCase().trim();

export const STAT_KEYS = ["PTS", "REB", "AST", "3PM", "STL", "BLK", "TOV", "PRA", "PR", "PA", "RA", "STK"];
export const STAT_IDX = {
  PTS: [4], REB: [5], AST: [6], "3PM": [7], STL: [8], BLK: [9], TOV: [10],
  PRA: [4, 5, 6], PR: [4, 5], PA: [4, 6], RA: [5, 6], STK: [8, 9],
};
const STAT_ALIASES = {
  pts: "PTS", pt: "PTS", point: "PTS", points: "PTS", p: "PTS",
  reb: "REB", rebs: "REB", rebound: "REB", rebounds: "REB", r: "REB",
  ast: "AST", asts: "AST", assist: "AST", assists: "AST", a: "AST",
  "3pm": "3PM", "3s": "3PM", "3pt": "3PM", "3pts": "3PM", threes: "3PM", three: "3PM", tpm: "3PM",
  stl: "STL", stls: "STL", steal: "STL", steals: "STL",
  blk: "BLK", blks: "BLK", block: "BLK", blocks: "BLK",
  tov: "TOV", to: "TOV", turnover: "TOV", turnovers: "TOV",
  pra: "PRA", pr: "PR", pa: "PA", ra: "RA", stk: "STK", stocks: "STK",
};

export function fold(s) {
  return (s || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, "")
    .replace(/[^a-z0-9]+/g, " ").trim();
}

export function statVal(row, stat) {
  const ix = STAT_IDX[stat];
  if (!ix || !row) return 0;
  let sum = 0;
  for (const i of ix) sum += Number(row[i] || 0);
  return sum;
}

export function fmtDate(yymmdd) {
  const s = String(yymmdd || "");
  if (s.length === 6) return `${parseInt(s.slice(2, 4), 10)}/${parseInt(s.slice(4, 6), 10)}`;
  return s;
}

export function fmtOdds(p) {
  if (p === null || p === undefined || Number.isNaN(Number(p))) return "Odds unavailable";
  const n = Math.round(Number(p));
  return n > 0 ? `+${n}` : `${n}`;
}

export function impProb(price) {
  if (price === null || price === undefined) return null;
  const p = Number(price);
  if (!p) return null;
  return p < 0 ? (-p) / (-p + 100) : 100 / (p + 100);
}

export function decOdds(price) {
  if (price === null || price === undefined) return null;
  const p = Number(price);
  if (!p) return null;
  return p < 0 ? 100 / (-p) + 1 : p / 100 + 1;
}

export function probToAmerican(prob) {
  if (!prob || prob <= 0.001 || prob >= 0.999) return "N/A";
  const o = prob >= 0.5 ? -Math.round((prob / (1 - prob)) * 100) : Math.round(((1 - prob) / prob) * 100);
  return o > 0 ? `+${o}` : `${o}`;
}

export function headshotUrl(pid) {
  return pid ? `https://cdn.nba.com/headshots/nba/latest/260x190/${pid}.png` : "";
}

export function initials(name) {
  return (name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join("");
}

export function pgroup(pos) {
  const c = (pos || "").toUpperCase().slice(0, 1);
  return (c === "G" || c === "F" || c === "C") ? c : "";
}

export function isBadInj(status) {
  const s = (status || "").toLowerCase();
  return s.includes("out") || s.includes("doubtful") || s.includes("inactive") || s.includes("suspended");
}

export function gradeClass(g) {
  if (g >= 7.8) return "hi";
  if (g >= 6.0) return "mid";
  return "lo";
}

export function hitClass(pct) {
  if (pct >= 62) return "hi";
  if (pct >= 45) return "mid";
  return "lo";
}

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function runSim10k(allLogs, vsLogs, stat, line, side) {
  const vals = allLogs.map(r => statVal(r, stat));
  if (!vals.length) return { p: 0.5, mean: 0, sd: 1, n: 0 };
  const l5 = vals.slice(0, 5);
  const l10 = vals.slice(0, 10);
  const vs = (vsLogs || []).slice(0, 8).map(r => statVal(r, stat));

  const pool = [];
  for (let k = 0; k < 4; k++) for (const v of l5) pool.push(v);
  for (let k = 0; k < 2; k++) for (const v of l10) pool.push(v);
  for (const v of vals.slice(0, 25)) pool.push(v);
  for (let k = 0; k < 3; k++) for (const v of vs) pool.push(v);

  const mean = pool.reduce((a, b) => a + b, 0) / pool.length;
  const variance = pool.reduce((a, b) => a + (b - mean) * (b - mean), 0) / pool.length;
  const sd = Math.max(Math.sqrt(variance), 0.75);

  let seed = ((pool.length * 1597334677) ^ Math.round(mean * 1000) ^ (vals.length * 2654435761)) >>> 0;
  const rand = () => {
    seed = (seed + 0x6D2B79F5) >>> 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const isOver = side.toUpperCase() === "OVER";
  let hits = 0;
  const N = 10000;
  for (let i = 0; i < N; i++) {
    let sample;
    if (rand() < 0.70) {
      sample = pool[Math.floor(rand() * pool.length)];
    } else {
      const u1 = Math.max(1e-7, rand());
      const u2 = rand();
      const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      sample = Math.max(0, Math.round(mean + z * sd));
    }
    if (isOver ? (sample > line) : (sample < line)) hits++;
  }
  return { p: hits / N, mean: Number(mean.toFixed(1)), sd: Number(sd.toFixed(1)), n: vals.length };
}

export function computeSearchGrade(simP, l5Hit, l10Hit, vsHit, price) {
  let score = simP * 75;
  if (l5Hit && l5Hit[1] > 0) score += (l5Hit[0] / l5Hit[1]) * 14;
  if (l10Hit && l10Hit[1] > 0) score += (l10Hit[0] / l10Hit[1]) * 7;
  if (vsHit && vsHit[1] > 0) score += (vsHit[0] / vsHit[1]) * 6;
  const ip = impProb(price);
  if (ip !== null) {
    const edge = simP - ip;
    score += Math.max(-12, Math.min(14, edge * 85));
  }
  return Math.round(Math.max(1.0, Math.min(10.0, score / 10)) * 10) / 10;
}

export function parseQuery(raw, players) {
  const txt = (raw || "").trim();
  if (!txt) return null;
  const toks = txt.split(/\s+/);
  let side = "OVER";
  let stat = null;
  let line = null;
  const nameToks = [];

  for (const tk of toks) {
    const lo = tk.toLowerCase().replace(/\+$/, "");
    if (lo === "u" || lo === "under") { side = "UNDER"; continue; }
    if (lo === "o" || lo === "over") { side = "OVER"; continue; }
    if (STAT_ALIASES[lo]) { stat = STAT_ALIASES[lo]; continue; }
    if (/^\d+(\.\d+)?$/.test(lo) && line === null) {
      let v = parseFloat(lo);
      if (tk.endsWith("+") || Number.isInteger(v)) v = v - 0.5;
      line = Math.max(0.5, v);
      continue;
    }
    nameToks.push(tk);
  }
  const nameQ = fold(nameToks.join(" "));
  const matches = matchPlayers(nameQ, players);
  return { raw: txt, nameQ, player: matches[0] || null, matches, stat, line, side };
}

export function matchPlayers(query, players) {
  const q = fold(query);
  if (!q) return [];
  const parts = q.split(" ").filter(Boolean);
  const scored = [];
  for (const p of players) {
    const fn = p._fold || (p._fold = fold(p[1]));
    const tm = ntm(p[2]).toLowerCase();
    let sc = 0;
    if (fn === q) sc = 100;
    else if (fn.startsWith(q)) sc = 85;
    else if (parts.every(pt => fn.includes(pt))) sc = 70;
    else if (parts.length === 1 && tm === q) sc = 65;
    else if (parts.some(pt => pt.length >= 3 && fn.includes(pt))) sc = 40;
    else if (q.length >= 4 && fn.split(" ").some(w => Math.abs(w.length - q.length) <= 2 && w.slice(0, 3) === q.slice(0, 3))) sc = 30;
    if (sc > 0) scored.push([sc, p]);
  }
  scored.sort((a, b) => b[0] - a[0] || a[1][1].localeCompare(b[1][1]));
  return scored.slice(0, 24).map(x => x[1]);
}

export function groupSimilarNames(matches) {
  const groups = new Map();
  for (const p of matches) {
    const words = p[1].split(/\s+/);
    const last = words[words.length - 1] || p[1];
    const first = words[0] || "";
    const key = matches.filter(x => x[1].endsWith(" " + last)).length > 1 ? `${last} (shared last name)`
      : matches.filter(x => x[1].startsWith(first + " ")).length > 1 ? `${first} (similar first name)`
      : "Best Matches";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  return Array.from(groups.entries());
}
