import {
  loadInitialDay, loadSearchData, loadDefenders, startMidnightWatcher,
  loadSaved, persistSaved, fmtYmdShort,
  SITE_ROOT,
} from "./data.js";
import {
  ntm, fold, statVal, fmtDate, fmtOdds, impProb, decOdds, probToAmerican,
  headshotUrl, initials, pgroup, isBadInj, gradeClass, hitClass, esc,
  runSim10k, computeSearchGrade, parseQuery, matchPlayers, groupSimilarNames, STAT_KEYS,
} from "./engine.js";

const MENU = [
  { id: "home", ic: "⌂", label: "Home", desc: "Today's top 1–10 Graded Legs, top Green Lottos, slate snapshot, and quick menu guide." },
  { id: "legs", ic: "◎", label: "Graded Legs", desc: "Every lined NBA prop scored 1.0–10.0 from the v12.13 model with 10k sim hit %, L5 games, and written reasons." },
  { id: "parlays", ic: "◈", label: "Parlays", desc: "Ready-to-bet Regular Parlays (from Graded Legs), green Lotto Parlays (from Green Lotto Favorites), and 3PM Parlays — combined odds, hit %, EV, L5 & vs-OPP, and a written Why." },
  { id: "lotto", ic: "★", label: "Green Lottos", desc: "Plus-money & alt-ladder plays ranked Favorite #1, #2, #3… (never 1–10 graded) plus Blow-Past-Line alerts." },
  { id: "slate", ic: "◫", label: "Slate & Ladders", desc: "Tonight's matchups, tip times ET, each opponent's weakest position (G/F/C), and 3-Point Ladders." },
  { id: "injuries", ic: "✚", label: "Injuries & Bumps", desc: "Out/Doubtful players and real 'Without [Player]' bench/rotation splits computed from this season's game logs." },
  { id: "search", ic: "⌕", label: "Search & Players", desc: "Search any NBA player/prop, adjust lines live for instant JR Bot Hit %, 4-season vs-OPP logs, and expected defenders." },
  { id: "saved", ic: "▤", label: "Saved Slip", desc: "Your saved Graded Legs and Green Lottos with combined probability, fair odds, and correlation warnings." },
  { id: "guide", ic: "?", label: "Menu Guide", desc: "Plain-English guide to every section, how 1–10 Grades differ from Green Lottos, and data sources." },
];

const state = {
  tab: document.body.dataset.defaultTab || "home",
  dayKey: "today",
  date: "",
  today: "",
  tomorrow: "",
  avail: [],
  board: null,
  fallbackMsg: "",
  loading: true,
  error: "",
  sdata: null,
  defenders: null,
  drawerOpen: false,
  filterOpen: false,
  modalItem: null,
  saved: loadSaved(),
  // Filters for Legs & Lotto
  f: {
    team: "ALL", pos: "ALL", stat: "ALL", minGrade: 0, blowOnly: false, side: "ALL", sort: "default",
    game: "ALL",   // game id picked from the game strip / Filter drawer (shared by Home, Legs, Lotto)
  },
  splits: {},      // per-card L5 strip mode: l5 | ha | opp
  pf: { cat: "all", sort: "hit" },   // Parlays tab: category (all|regular|lotto|3pm) and sort (hit|ev|odds_hi|odds_lo)
  // Search / Player Prop Hub state
  sq: "",
  acOpen: false,
  az: "ALL",
  playerId: null,
  pStat: "PTS",
  pSide: "OVER",
  pLine: 15.5,
  pWin: "L10",     // L5 | L10 | L20 | SEASON
  pLoc: "ALL",     // ALL | HOME | AWAY
  pVsOpp: false,
  pMin20: false,
};

const appEl = document.getElementById("app");
let touchStartX = null;

function bkAbbr(b){const m={FanDuel:"FD",DraftKings:"DK",BetMGM:"MGM",Caesars:"CZR",Fanatics:"FAN"};return m[b]||(b?b.slice(0,2).toUpperCase():"");}
function avaHtml(pid, name, cls = "") {
  const ini = esc(initials(name));
  const url = headshotUrl(pid);
  if (!url) return `<div class="ava ${cls}">${ini}</div>`;
  return `<div class="ava ${cls}"><img src="${url}" alt="" loading="lazy" onerror="this.remove();this.parentNode.textContent='${ini}'"></div>`;
}

function l5StripHtml(l5, line, side) {
  if (!l5 || !l5.length) return "";
  const isOver = (side || "OVER").toUpperCase() === "OVER";
  return `<div class="l5-strip">${l5.map(g => {
    const [val, min, dt, opp, hm] = g;
    const hit = isOver ? (val > line) : (val < line);
    return `<div class="l5-cell ${hit ? "hit" : ""}">
      <div class="lv num">${val}</div>
      <div class="lm num">${min}m · ${hm ? "vs" : "@"}${esc(opp)}</div>
      <div class="ld num">${esc(dt)}</div>
    </div>`;
  }).join("")}</div>`;
}

// ---- Game strip (Home / Legs / Lotto) ----
function activeGameId() {
  const f = state.f;
  const games = state.board?.games || [];
  if (f.game && f.game !== "ALL" && games.some(g => g.id === f.game)) return f.game;
  if (f.team && f.team !== "ALL") {
    const g = games.find(g => g.away === f.team || g.home === f.team);
    if (g) return g.id;
  }
  return "ALL";
}
function shortTime(t) {
  return String(t || "").replace(/\s*ET\s*$/i, "").trim();
}
function gameStripHtml() {
  const games = state.board?.games || [];
  if (!games.length) return "";
  const act = activeGameId();
  return `<div class="game-strip" role="group" aria-label="Filter by game">
    <button class="gpill ${act === "ALL" ? "on" : ""}" data-game-pill="ALL" aria-pressed="${act === "ALL"}">All Games</button>
    ${games.map(g => `<button class="gpill ${act === g.id ? "on" : ""}" data-game-pill="${esc(g.id)}" aria-pressed="${act === g.id}">
      <span class="gt-teams">${esc(g.away)} @ ${esc(g.home)}</span>${g.time ? `<span class="gt-time">· ${esc(shortTime(g.time))}</span>` : ""}
    </button>`).join("")}
  </div>`;
}
function inActiveGame(x) {
  const act = activeGameId();
  return act === "ALL" || String(x.g) === String(act);
}

// ---- Card L5 split toggles (L5 / Home L5 or Away L5 / vs OPP) ----
function splitGames(item, mode) {
  if (mode === "ha") return item.ha5 || [];
  if (mode === "opp") return item.opp5 || [];
  return item.l5 || [];
}
function splitLabel(item, mode) {
  if (mode === "ha") return item.h ? "Home L5" : "Away L5";
  if (mode === "opp") return `vs ${item.o}`;
  return "L5";
}
function splitSummary(item, mode) {
  const games = splitGames(item, mode);
  const isOver = (item.side || "OVER").toUpperCase() === "OVER";
  const lbl = splitLabel(item, mode);
  if (!games.length) {
    if (mode === "opp") return `No recent games vs ${item.o} in logs`;
    if (mode === "ha") return `No ${item.h ? "home" : "away"} games in this season's logs`;
    return "No recent games in logs";
  }
  const hits = games.filter(g => isOver ? g[0] > item.l : g[0] < item.l).length;
  const avg = Math.round(games.reduce((a, g) => a + Number(g[0] || 0), 0) / games.length * 10) / 10;
  const cnt = mode === "opp" ? ` (${games.length}g)` : (games.length < 5 ? ` (${games.length}g)` : "");
  return `${lbl}${cnt}: ${hits}/${games.length} (avg ${avg})`;
}
function splitCellsHtml(item, mode) {
  const games = splitGames(item, mode);
  if (!games.length) {
    const msg = mode === "opp" ? `No recent games vs ${item.o} in logs`
      : mode === "ha" ? `No ${item.h ? "home" : "away"} games in this season's logs` : "No recent games in logs";
    return `<div class="l5-empty">${esc(msg)}</div>`;
  }
  const isOver = (item.side || "OVER").toUpperCase() === "OVER";
  return `<div class="l5-strip" style="grid-template-columns:repeat(${Math.max(games.length, 1)},1fr)">${games.map(g => {
    const [val, min, dt, opp, hm] = g;
    const hit = isOver ? (val > item.l) : (val < item.l);
    const prior = String(dt).split("/").length === 3;
    return `<div class="l5-cell ${hit ? "hit" : ""} ${prior ? "prior" : ""}">
      <div class="lv num">${val}</div>
      <div class="lm num">${min}m · ${hm ? "vs" : "@"}${esc(opp)}</div>
      <div class="ld num">${esc(dt)}</div>
    </div>`;
  }).join("")}</div>`;
}
function splitBlockHtml(item) {
  if (!item || !item.l5) return "";
  const hasSplits = Array.isArray(item.ha5) || Array.isArray(item.opp5);
  if (!hasSplits) return l5StripHtml(item.l5, item.l, item.side);
  let mode = state.splits[item.id] || "l5";
  if (mode !== "l5" && mode !== "ha" && mode !== "opp") mode = "l5";
  const oppN = (item.opp5 || []).length;
  const id = esc(item.id);
  const tog = (m, lbl) => `<button type="button" class="sp-tog ${mode === m ? "on" : ""}" data-split="${m}" data-split-id="${id}" aria-pressed="${mode === m}">${esc(lbl)}</button>`;
  return `<div class="split-block" data-split-block="${id}">
    <div class="sp-row">
      <div class="sp-togs">${tog("l5", "L5")}${tog("ha", splitLabel(item, "ha"))}${tog("opp", `vs ${item.o}${oppN < 5 ? ` (${oppN})` : ""}`)}</div>
      <div class="sp-sum num">${esc(splitSummary(item, mode))}</div>
    </div>
    ${splitCellsHtml(item, mode)}
  </div>`;
}
function findCardItem(id) {
  const b = state.board;
  if (!b) return null;
  return (b.legs || []).find(x => x.id === id) || (b.lotto || []).find(x => x.id === id) || null;
}


// ======================= PARLAYS (Regular · Lotto · 3PM) =======================
// Data comes from board.parlays built by build_v2.py from that day's Graded Legs / Green Lottos.
function parlayData() {
  const p = state.board && state.board.parlays;
  return p && typeof p === "object" ? p : null;
}
function allParlays() {
  const p = parlayData();
  if (!p) return [];
  return [...(p.regular || []), ...(p.lotto || []), ...(p.threes_regular || []), ...(p.threes_lotto || []), ...(p.sgp || [])];
}
function isLottoParlay(pz) { return pz.cat === "lotto" || pz.cat === "3pm_lotto"; }
function is3pmParlay(pz) { return pz.cat === "3pm_regular" || pz.cat === "3pm_lotto"; }
function gameKeyOf(gid) {
  const g = (state.board?.games || []).find(x => String(x.id) === String(gid));
  return g ? `${g.away} @ ${g.home}` : "";
}
// Full-slate parlays show on "All Games"; with one game picked, show slate parlays that include a leg
// from that game plus that game's same-game parlays (SGPs never show on the full slate).
function parlaysForView() {
  const ag = activeGameId();
  return allParlays().filter(pz => {
    if (ag === "ALL") return !pz.sgp;
    if (pz.sgp) return String(pz.game) === String(ag);
    return (pz.legs || []).some(l => String(l.g) === String(ag));
  });
}
function parlayCatMatch(pz, cat) {
  if (cat === "regular") return pz.cat === "regular";
  if (cat === "lotto") return pz.cat === "lotto";
  if (cat === "3pm") return is3pmParlay(pz);
  return true;
}
function sortParlays(list, sort) {
  const a = list.slice();
  if (sort === "ev") a.sort((x, y) => (y.ev ?? -99) - (x.ev ?? -99));
  else if (sort === "odds_hi") a.sort((x, y) => (y.dec ?? 0) - (x.dec ?? 0));
  else if (sort === "odds_lo") a.sort((x, y) => (x.dec ?? 0) - (y.dec ?? 0));
  else a.sort((x, y) => (y.hit_p ?? 0) - (x.hit_p ?? 0));
  return a;
}
function pctTxt(p, d = 1) { return p === null || p === undefined ? "N/A" : `${(p * 100).toFixed(d)}%`; }
function evTxt(ev) { return ev === null || ev === undefined ? "N/A" : `${ev >= 0 ? "+" : ""}${(ev * 100).toFixed(1)}%`; }
function hrTxt(h) { return h && h.length >= 2 && h[1] ? `${h[0]}/${h[1]}` : "N/A"; }
function parlayBadge(pz) {
  const sgp = pz.sgp ? " · SAME GAME" : "";
  if (pz.cat === "lotto") return `★ LOTTO #${pz.lotto_no} · ${pz.n_legs}-LEG${sgp}`;
  if (pz.cat === "3pm_lotto") return `★ 3PM LOTTO #${pz.lotto_no} · ${pz.n_legs}-LEG${sgp}`;
  if (pz.cat === "3pm_regular") return `3PM · ${pz.tier.toUpperCase()}${sgp}`;
  return `REGULAR · ${pz.tier.toUpperCase()}${sgp}`;
}
function parlayLegRowHtml(lg, graded) {
  const ha = lg.h ? `vs ${lg.o}` : `@ ${lg.o}`;
  const mk = gameKeyOf(lg.g);
  return `<div class="pl-row">
    <div class="pl-main">
      <button class="pname-btn pl-name" data-open-player="${esc(lg.pid || "")}" data-player-name="${esc(lg.n)}" data-stat="${esc(lg.s)}" data-line="${lg.l}" data-side="${esc(lg.side)}">${esc(lg.n)}</button>
      <span class="pl-meta">${esc(lg.t)} · ${esc(mk || ha)}${lg.gt ? ` · ${esc(shortTime(lg.gt))}` : ""}</span>
    </div>
    <div class="pl-prop num"><span class="side ${lg.side === "UNDER" ? "u" : ""}">${esc(lg.side)}</span> ${lg.l} ${esc(lg.s)}</div>
    <div class="pl-stats num">
      <span class="odds-pill ${lg.price > 0 ? "plus" : ""} num">${fmtOdds(lg.price)} <small>${esc(bkAbbr(lg.book))}</small></span>
      ${lg.sim_p !== null && lg.sim_p !== undefined ? `<span class="jr-hit ${hitClass(lg.sim_p * 100)} num">JR Bot ${pctTxt(lg.sim_p)}</span>` : ""}
      ${graded && lg.grade10 !== null && lg.grade10 !== undefined ? `<span class="pl-grade ${gradeClass(lg.grade10)} num">${Number(lg.grade10).toFixed(1)}/10</span>` : ""}
      ${!graded && lg.fav_rank ? `<span class="pl-fav num">★ Fav #${lg.fav_rank}</span>` : ""}
      <span class="pl-hr">L5 ${hrTxt(lg.l5_hit)}</span>
      <span class="pl-hr">vs ${esc(lg.o)} ${hrTxt(lg.vs_hit)}</span>
      ${lg.blow_past ? `<span class="pl-blow" title="${esc(lg.blow_txt || "Blow-Past-Line")}">⚡ Blow-Past</span>` : ""}
      ${lg.inj ? `<span class="pl-inj">${esc(lg.inj)}</span>` : ""}
    </div>
  </div>`;
}
function parlaySavedAll(pz) {
  return (pz.legs || []).length > 0 && pz.legs.every(l => isSaved(l.id));
}
function parlayCardHtml(pz, compact = false) {
  const lotto = isLottoParlay(pz);
  const graded = !lotto;
  const savedAll = parlaySavedAll(pz);
  const id = esc(pz.id);
  return `<article class="pcard ${lotto ? "lotto-pcard" : ""} ${is3pmParlay(pz) ? "pm-pcard" : ""}" data-parlay-card="${id}">
    <div class="pc-hd">
      <span class="pc-badge ${lotto ? "lotto" : ""} ${is3pmParlay(pz) ? "pm" : ""}">${esc(parlayBadge(pz))}</span>
      <span class="pc-odds num ${pz.am > 0 ? "plus" : ""}">${esc(pz.odds_txt)}</span>
    </div>
    <div class="pc-metrics num">
      <div class="pc-m"><span class="v">${pctTxt(pz.hit_p, pz.hit_p < 0.01 ? 2 : 1)}</span><span class="k">Combined Hit</span></div>
      <div class="pc-m"><span class="v ${pz.ev >= 0 ? "pos" : "neg"}">${evTxt(pz.ev)}</span><span class="k">EV</span></div>
      ${graded && pz.avg_grade !== null && pz.avg_grade !== undefined ? `<div class="pc-m"><span class="v">${Number(pz.avg_grade).toFixed(1)}<small>/10</small></span><span class="k">Avg Grade</span></div>` : ""}
      <div class="pc-m"><span class="v">${pz.n_legs}</span><span class="k">Legs${pz.sgp ? " · SGP" : ` · ${pz.games.length} games`}</span></div>
      ${lotto && pz.blow_n ? `<div class="pc-m"><span class="v">⚡${pz.blow_n}</span><span class="k">Blow-Past</span></div>` : ""}
    </div>
    ${pz.sgp ? `<div class="pc-sgp">Same-game parlay for ${esc(gameKeyOf(pz.game))} · shown only with this game selected · combined hit assumes independence</div>` : ""}
    <div class="pl-list">${(pz.legs || []).map(l => parlayLegRowHtml(l, graded)).join("")}</div>
    <details class="pc-why">
      <summary>Why this parlay?</summary>
      <div class="pc-why-body">${esc(pz.why || "")}</div>
    </details>
    <div class="card-acts pc-acts">
      <button class="btn-sm ${savedAll ? "saved" : "pri"}" data-save-parlay="${id}">${savedAll ? "✓ All Legs Saved" : "+ Save All Legs"}</button>
      <button class="btn-sm" data-copy-parlay="${id}">Copy Slip</button>
    </div>
  </article>`;
}
function parlaySlipText(pz) {
  const lines = [`JrPickz · ${parlayBadge(pz).replace("★ ", "")} · ${pz.odds_txt} · Hit ${pctTxt(pz.hit_p)} · EV ${evTxt(pz.ev)}${!isLottoParlay(pz) && pz.avg_grade != null ? ` · Avg grade ${Number(pz.avg_grade).toFixed(1)}/10` : ""}`];
  (pz.legs || []).forEach((l, i) => {
    lines.push(`${i + 1}. ${l.n} (${l.t} ${l.h ? "vs" : "@"} ${l.o}) ${l.side} ${l.l} ${l.s} ${fmtOdds(l.price)} ${bkAbbr(l.book)} · JR Bot ${pctTxt(l.sim_p)}${!isLottoParlay(pz) && l.grade10 != null ? ` · ${Number(l.grade10).toFixed(1)}/10` : ""} · L5 ${hrTxt(l.l5_hit)} · vs OPP ${hrTxt(l.vs_hit)}`);
  });
  lines.push("21+ only. Bet responsibly.");
  return lines.join("\n");
}
function findParlay(id) { return allParlays().find(p => p.id === id) || null; }
function toastMsg(msg) {
  let t = document.getElementById("jr-toast");
  if (!t) { t = document.createElement("div"); t.id = "jr-toast"; t.className = "jr-toast"; document.body.appendChild(t); }
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastMsg._h);
  toastMsg._h = setTimeout(() => t.classList.remove("show"), 1800);
}
function copyText(txt) {
  if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(txt);
  return new Promise((res, rej) => {
    try {
      const ta = document.createElement("textarea");
      ta.value = txt; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      document.execCommand("copy"); ta.remove(); res();
    } catch (e) { rej(e); }
  });
}
function parlayEmptyHtml(kind) {
  const b = state.board;
  const c = b?.counts || {};
  const dayLbl = state.dayKey === "tomorrow" ? "Tomorrow's" : "Today's";
  if (!c.lined_props) return `<div class="empty"><h3>Lines not posted yet</h3><p>${esc(dayLbl)} sportsbook lines aren't posted yet, so parlays will appear after the next rebuild once props are lined.</p></div>`;
  if (kind === "lotto" && !(b.lotto || []).length) return `<div class="empty"><h3>No Green Lottos priced yet</h3><p>Lotto Parlays are built only from Green Lotto Favorites, which aren't available for this board yet.</p></div>`;
  if (kind === "3pm") return `<div class="empty"><h3>No 3PM parlays for this view</h3><p>Not enough lined 3-pointers-made props match this filter yet.</p></div>`;
  return `<div class="empty"><h3>No parlays match this view</h3><p>Try another category, game, or sort.</p></div>`;
}
function parlaySectionHtml(title, sub, list, kind, sort) {
  const sorted = sortParlays(list, sort);
  return `<div class="sec-hd pc-sec"><h2>${title} <span class="pc-count num">${sorted.length}</span></h2></div>
    ${sub ? `<div class="pc-sub">${sub}</div>` : ""}
    <div class="pgrid">${sorted.length ? sorted.map(p => parlayCardHtml(p)).join("") : parlayEmptyHtml(kind)}</div>`;
}
function renderParlays() {
  const b = state.board;
  if (!b) return `<div class="empty"><h3>No board available yet</h3><p>${esc(state.fallbackMsg || "Check back after the next rebuild.")}</p></div>`;
  const ag = activeGameId();
  const agObj = ag === "ALL" ? null : (b.games || []).find(g => g.id === ag);
  const view = parlaysForView();
  const cat = state.pf.cat || "all";
  const sort = state.pf.sort || "hit";
  const cnt = k => view.filter(p => parlayCatMatch(p, k)).length;
  const gTag = agObj ? ` · ${esc(agObj.away)} @ ${esc(agObj.home)}` : "";
  const cats = [["all", "All"], ["regular", "Regular"], ["lotto", "★ Lotto"], ["3pm", "3PM"]];
  const sorts = [["hit", "Highest Hit %"], ["ev", "Best EV"], ["odds_hi", "Highest Odds"], ["odds_lo", "Lowest Odds"]];
  let body = "";
  if (!(b.counts || {}).lined_props || !parlayData()) {
    body = parlayEmptyHtml("all");
  } else {
    if (cat === "all" || cat === "regular") body += parlaySectionHtml(`◎ Regular Parlays${gTag}`, "Built only from <strong>Graded Legs</strong> (1.0–10.0 grade on every leg). One leg per game.", view.filter(p => p.cat === "regular"), "regular", sort);
    if (cat === "all" || cat === "lotto") body += parlaySectionHtml(`★ Lotto Parlays${gTag}`, "Built only from <strong style=\"color:var(--lotto)\">Green Lotto Favorites</strong> · ranked ★ Lotto #1, #2, #3… · never 1–10 graded.", view.filter(p => p.cat === "lotto"), "lotto", sort);
    if (cat === "all" || cat === "3pm") {
      const r3 = view.filter(p => p.cat === "3pm_regular");
      const l3 = view.filter(p => p.cat === "3pm_lotto");
      body += `<div class="sec-hd pc-sec"><h2>3PM Parlays (3-Pointers Made)${gTag} <span class="pc-count num">${r3.length + l3.length}</span></h2></div>
        <div class="pc-sub">Every leg is a <strong>3PM</strong> prop. Regular 3PM slips use Graded 3PM Legs; green 3PM Lotto slips use Green Lotto 3PM Favorites.</div>`;
      if (!r3.length && !l3.length) body += `<div class="pgrid">${parlayEmptyHtml("3pm")}</div>`;
      else {
        if (r3.length) body += `<div class="pc-sub2">Regular 3PM Parlays</div><div class="pgrid">${sortParlays(r3, sort).map(p => parlayCardHtml(p)).join("")}</div>`;
        if (l3.length) body += `<div class="pc-sub2 lotto">★ 3PM Lotto Parlays</div><div class="pgrid">${sortParlays(l3, sort).map(p => parlayCardHtml(p)).join("")}</div>`;
      }
    }
  }
  return `
    ${gameStripHtml()}
    <div class="sec-hd" style="margin-top:2px">
      <h2>◈ Parlays${gTag} · ${cnt(cat)}</h2>
    </div>
    ${agObj ? `<div class="pc-sub">Showing ${view.filter(p => !p.sgp).length} full-slate parlay(s) with a ${esc(agObj.away)} @ ${esc(agObj.home)} leg + ${view.filter(p => p.sgp).length} same-game parlay(s) for this game.</div>` : ""}
    <div class="chips-row pc-cats">
      ${cats.map(([k, l]) => `<button class="chip ${cat === k ? "on" : ""}" data-pcat="${k}">${l} <span class="num">${cnt(k)}</span></button>`).join("")}
    </div>
    <div class="chips-row pc-sorts">
      <span class="pc-sortlbl">Sort</span>
      ${sorts.map(([k, l]) => `<button class="chip srt ${sort === k ? "on" : ""}" data-psort="${k}">${l}</button>`).join("")}
    </div>
    ${body}
  `;
}
function homeParlaysPreviewHtml() {
  const b = state.board;
  if (!b) return "";
  const ag = activeGameId();
  const view = parlaysForView();
  const best = (list) => sortParlays(list, "hit")[0] || null;
  const picks = [];
  const r = best(view.filter(p => p.cat === "regular"));
  const l = best(view.filter(p => p.cat === "lotto"));
  const t = best(view.filter(p => is3pmParlay(p)));
  if (r) picks.push(r);
  if (l) picks.push(l);
  if (t) picks.push(t);
  const total = view.length;
  let inner;
  if (!(b.counts || {}).lined_props || !parlayData()) inner = parlayEmptyHtml("all");
  else if (!picks.length) inner = parlayEmptyHtml("all");
  else inner = `<div class="pgrid preview">${picks.map(p => parlayCardHtml(p, true)).join("")}</div>`;
  return `
    <div class="sec-hd">
      <h2>◈ Ready-to-Bet Parlays${ag !== "ALL" ? ` · ${esc(gameKeyOf(ag))}` : ""}</h2>
      <button class="more" data-go-tab="parlays">See all parlays (${total}) →</button>
    </div>
    ${inner}
  `;
}
// ===================== END PARLAYS =====================

function isSaved(id) {
  return state.saved.some(x => x.id === id);
}

function toggleSave(item) {
  if (!item || !item.id) return;
  const idx = state.saved.findIndex(x => x.id === item.id);
  if (idx >= 0) state.saved.splice(idx, 1);
  else state.saved.push(item);
  persistSaved(state.saved);
  render();
}

function jrHitBadge(simP) {
  if (simP === null || simP === undefined) return "";
  const pct = Math.round(simP * 1000) / 10;
  return `<span class="jr-hit ${hitClass(pct)} num">JR Bot ${pct.toFixed(1)}%</span>`;
}

function legCardHtml(leg, compact = false) {
  const saved = isSaved(leg.id);
  const ha = leg.h ? `vs ${leg.o}` : `@ ${leg.o}`;
  const sideCls = leg.side === "UNDER" ? "u" : "";
  const gCls = gradeClass(leg.grade10);
  const evTxt = leg.ev !== null && leg.ev !== undefined ? `${leg.ev >= 0 ? "+" : ""}${(leg.ev * 100).toFixed(1)}% EV` : "";
  return `<article class="card">
    <div class="card-top">
      ${avaHtml(leg.pid, leg.n)}
      <div class="who">
        <button class="pname-btn" data-open-player="${esc(leg.pid || "")}" data-player-name="${esc(leg.n)}" data-stat="${esc(leg.s)}" data-line="${leg.l}" data-side="${esc(leg.side)}">${esc(leg.n)}</button>
        <div class="meta-line">
          <span>${esc(leg.t)}${leg.pos ? " · " + esc(leg.pos) : ""}</span>
          <span class="ha-tag ${leg.h ? "h" : ""}">${esc(ha)}</span>
          ${leg.gt ? `<span>${esc(leg.gt)}</span>` : ""}
        </div>
      </div>
      <div class="g10 ${gCls} num" title="v12.13 Grade (1–10)">
        <span class="n">${leg.grade10.toFixed(1)}</span>
        <span class="t">/10</span>
      </div>
    </div>
    <div class="prop-row">
      <div class="prop-main num"><span class="side ${sideCls}">${esc(leg.side)}</span> ${leg.l} ${esc(leg.s)}</div>
      <div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap">
        ${jrHitBadge(leg.sim_p)}
        <span class="odds-pill num">${fmtOdds(leg.price)} ${esc(bkAbbr(leg.book))}</span>
      </div>
    </div>
    ${leg.blow_past ? `<div class="blow-tag">⚡ ${esc(leg.blow_txt)}</div>` : ""}
    <div class="reason-1l">${esc(leg.reason_short)}${evTxt && !leg.reason_short.includes("EV") ? " · " + evTxt : ""}</div>
    ${splitBlockHtml(leg)}
    <div class="card-acts">
      <button class="btn-sm" data-why-leg="${esc(leg.id)}">Why ${leg.grade10.toFixed(1)}?</button>
      <button class="btn-sm" data-open-player="${esc(leg.pid || "")}" data-player-name="${esc(leg.n)}" data-stat="${esc(leg.s)}" data-line="${leg.l}" data-side="${esc(leg.side)}">Chart &amp; Props</button>
      <button class="btn-sm ${saved ? "saved" : "pri"}" data-save-leg="${esc(leg.id)}" style="margin-left:auto">${saved ? "✓ Saved" : "+ Save"}</button>
    </div>
  </article>`;
}

function lottoCardHtml(lt) {
  const saved = isSaved(lt.id);
  const ha = lt.h ? `vs ${lt.o}` : `@ ${lt.o}`;
  return `<article class="card lotto-card">
    <div class="card-top">
      ${avaHtml(lt.pid, lt.n)}
      <div class="who">
        <button class="pname-btn" data-open-player="${esc(lt.pid || "")}" data-player-name="${esc(lt.n)}" data-stat="${esc(lt.s)}" data-line="${lt.l}" data-side="${esc(lt.side)}">${esc(lt.n)}</button>
        <div class="meta-line">
          <span>${esc(lt.t)}${lt.pos ? " · " + esc(lt.pos) : ""}</span>
          <span class="ha-tag ${lt.h ? "h" : ""}">${esc(ha)}</span>
          ${lt.gt ? `<span>${esc(lt.gt)}</span>` : ""}
        </div>
      </div>
      <div class="fav-badge num">★ Favorite #${lt.rank}</div>
    </div>
    <div class="prop-row">
      <div class="prop-main num"><span class="side">${esc(lt.side)}</span> ${lt.l} ${esc(lt.s)}</div>
      <div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap">
        ${jrHitBadge(lt.sim_p)}
        <span class="odds-pill plus num">${fmtOdds(lt.price)} ${esc(bkAbbr(lt.book))}</span>
      </div>
    </div>
    ${lt.blow_past ? `<div class="blow-tag">⚡ ${esc(lt.blow_txt)}</div>` : ""}
    <div class="reason-1l">${esc(lt.reason_short)}</div>
    ${splitBlockHtml(lt)}
    <div class="card-acts">
      <button class="btn-sm" data-why-lotto="${esc(lt.id)}">Why #${lt.rank}?</button>
      <button class="btn-sm" data-open-player="${esc(lt.pid || "")}" data-player-name="${esc(lt.n)}" data-stat="${esc(lt.s)}" data-line="${lt.l}" data-side="${esc(lt.side)}">Chart &amp; Props</button>
      <button class="btn-sm ${saved ? "saved" : "pri"}" data-save-lotto="${esc(lt.id)}" style="margin-left:auto">${saved ? "✓ Saved" : "+ Save"}</button>
    </div>
  </article>`;
}

function applyFilters(list, isLotto = false) {
  const f = state.f;
  let out = list.filter(x => {
    if (f.team !== "ALL" && x.t !== f.team && x.o !== f.team) return false;
    if (!inActiveGame(x)) return false;
    if (f.pos !== "ALL" && x.grp !== f.pos) return false;
    if (f.stat !== "ALL" && x.s !== f.stat) return false;
    if (!isLotto && f.minGrade > 0 && x.grade10 < f.minGrade) return false;
    if (f.blowOnly && !x.blow_past) return false;
    if (f.side !== "ALL" && x.side !== f.side) return false;
    return true;
  });
  if (f.sort === "ev") out.sort((a, b) => (b.ev ?? -9) - (a.ev ?? -9));
  else if (f.sort === "odds") out.sort((a, b) => (b.price ?? -9999) - (a.price ?? -9999));
  else if (f.sort === "az") out.sort((a, b) => a.n.localeCompare(b.n));
  else if (f.sort === "grade" && !isLotto) out.sort((a, b) => b.grade10 - a.grade10);
  return out;
}

function activeFilterChipsHtml() {
  const f = state.f;
  const chips = [];
  const ag = activeGameId();
  if (ag !== "ALL") {
    const g = (state.board?.games || []).find(x => x.id === ag);
    if (g) chips.push(["game", `Game: ${g.away} @ ${g.home}`]);
  }
  if (f.team !== "ALL") chips.push(["team", `Team: ${f.team}`]);
  if (f.pos !== "ALL") chips.push(["pos", `Pos: ${f.pos}`]);
  if (f.stat !== "ALL") chips.push(["stat", `Prop: ${f.stat}`]);
  if (f.minGrade > 0) chips.push(["minGrade", `Grade ≥ ${f.minGrade}`]);
  if (f.blowOnly) chips.push(["blowOnly", "⚡ Blow Past Line"]);
  if (f.side !== "ALL") chips.push(["side", f.side]);
  if (f.sort !== "default") chips.push(["sort", `Sort: ${f.sort.toUpperCase()}`]);
  if (!chips.length) return "";
  return `<div class="chips-row">${chips.map(([k, lbl]) => `<button class="chip act" data-clear-f="${k}">${esc(lbl)} ✕</button>`).join("")}<button class="chip" data-clear-f="ALL">Reset all</button></div>`;
}

function hasActiveFilters() {
  const f = state.f;
  return activeGameId() !== "ALL" || f.team !== "ALL" || f.pos !== "ALL" || f.stat !== "ALL" || f.minGrade > 0 || f.blowOnly || f.side !== "ALL" || f.sort !== "default";
}

// ---- VIEWS ----
function renderHome() {
  const b = state.board;
  if (!b) return `<div class="empty"><h3>No board available yet</h3><p>${esc(state.fallbackMsg || "Check back after the next rebuild.")}</p></div>`;
  const c = b.counts || {};
  const agId = activeGameId();
  const agObj = agId === "ALL" ? null : (b.games || []).find(g => g.id === agId);
  const gLegs = applyFilters(b.legs || [], false);
  const gLotto = applyFilters(b.lotto || [], true);
  const topLegs = gLegs.slice(0, agObj ? 12 : 8);
  const topLotto = gLotto.slice(0, agObj ? 12 : 8);
  const blowLegs = gLegs.filter(x => x.blow_past).slice(0, 6);
  const slateGames = (b.games || []).filter(g => !agObj || g.id === agObj.id);
  const gTag = agObj ? ` · ${esc(agObj.away)} @ ${esc(agObj.home)}` : "";

  return `
    ${gameStripHtml()}
    <div class="summary-strip">
      <div class="stat-tile"><div class="v num">${c.games || 0}</div><div class="k">Games</div></div>
      <div class="stat-tile"><div class="v num">${c.lined_props || 0}</div><div class="k">Lined Props</div></div>
      <div class="stat-tile"><div class="v num">${c.graded_legs || 0}</div><div class="k">Graded Legs</div></div>
      <div class="stat-tile"><div class="v num">${c.lotto_favorites || 0}</div><div class="k">Green Lottos</div></div>
    </div>
    <div style="font-size:11.5px;color:var(--mu);margin:-6px 0 10px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px">
      <span>Board: <strong>${esc(fmtYmdShort(b.date))}</strong> · Updated ${esc(b.saved || b.generated)}</span>
      <a href="${SITE_ROOT}d/${esc(b.date)}/" target="_blank" rel="noopener">Full v12.13 board ↗</a>
    </div>

    <div class="sec-hd">
      <h2>◎ Top Graded Legs (1–10)${gTag}</h2>
      <button class="more" data-go-tab="legs">All ${agObj ? gLegs.length : (c.graded_legs || 0)} →</button>
    </div>
    <div class="carousel">${topLegs.length ? topLegs.map(l => legCardHtml(l, true)).join("") : `<div class="empty">${agObj ? "No graded legs in this game match the filters." : "No graded legs yet for this date."}</div>`}</div>

    <div class="sec-hd">
      <h2>★ Top Green Lottos (Favorites)${gTag}</h2>
      <button class="more" data-go-tab="lotto">All ${agObj ? gLotto.length : (c.lotto_favorites || 0)} →</button>
    </div>
    <div class="carousel">${topLotto.length ? topLotto.map(lt => lottoCardHtml(lt)).join("") : `<div class="empty">${agObj ? "No Green Lottos in this game match the filters." : "No plus-money lottos priced yet for this date."}</div>`}</div>

    ${homeParlaysPreviewHtml()}

    ${blowLegs.length ? `
      <div class="sec-hd">
        <h2>⚡ Expected to Blow Past Line${gTag}</h2>
        <button class="more" data-go-blow="1">Filter all (${c.blow_past || blowLegs.length}) →</button>
      </div>
      <div class="carousel">${blowLegs.map(l => legCardHtml(l, true)).join("")}</div>
    ` : ""}

    <details class="acc" open>
      <summary>◫ ${state.dayKey === "tomorrow" ? "Tomorrow's" : "Today's"} Slate (${slateGames.length}${agObj ? ` of ${(b.games || []).length}` : ""} Game${slateGames.length === 1 ? "" : "s"})</summary>
      <div class="acc-body">
        ${slateGames.map(g => `<div class="bump-row slate-pick ${activeGameId() === g.id ? "sel" : ""}" data-game-pill="${esc(g.id)}" role="button" tabindex="0" title="Show only this game">
          <div>
            <strong>${esc(g.away)} @ ${esc(g.home)}</strong>
            <div style="font-size:11.5px;color:var(--mu)">${g.home_weak ? esc(g.home_weak.txt) : ""}</div>
          </div>
          <span class="num" style="color:var(--g);font-weight:750;font-size:12px">${esc(g.time || "TBD")}</span>
        </div>`).join("") || "No games listed."}
        <div style="margin-top:8px"><button class="btn-sm" data-go-tab="slate">Open full Slate &amp; 3PM Ladders →</button></div>
      </div>
    </details>

    <div class="sec-hd"><h2>? Left Menu Guide</h2><button class="more" data-go-tab="guide">Full Guide →</button></div>
    <div class="guide-grid">
      ${MENU.slice(0, 6).map(m => `<button class="guide-item" data-go-tab="${m.id}" style="text-align:left">
        <div class="guide-ic">${m.ic}</div>
        <div><h4>${esc(m.label)}</h4><p>${esc(m.desc)}</p></div>
      </button>`).join("")}
    </div>
  `;
}

function renderLegs() {
  const b = state.board;
  if (!b) return `<div class="empty">No board loaded for this date.</div>`;
  const rows = applyFilters(b.legs || [], false);
  return `
    ${gameStripHtml()}
    <div class="sec-hd" style="margin-top:2px">
      <h2>◎ Graded Legs (1.0 – 10.0) · ${rows.length}</h2>
      <button class="btn-sm" data-open-filter="1">Filters &amp; Sort</button>
    </div>
    <div class="chips-row">
      <button class="chip ${state.f.minGrade === 0 && !state.f.blowOnly ? "on" : ""}" data-quick-leg="all">All</button>
      <button class="chip ${state.f.minGrade === 8 ? "on" : ""}" data-quick-leg="elite">8.0+ Elite</button>
      <button class="chip ${state.f.blowOnly ? "on" : ""}" data-quick-leg="blow">⚡ Blow Past Line</button>
      <button class="chip ${state.f.side === "OVER" ? "on" : ""}" data-quick-leg="over">OVER</button>
      <button class="chip ${state.f.side === "UNDER" ? "on" : ""}" data-quick-leg="under">UNDER</button>
    </div>
    ${activeFilterChipsHtml()}
    <div class="grid-cards">
      ${rows.length ? rows.slice(0, 80).map(l => legCardHtml(l)).join("") : '<div class="empty">No legs match those filters. <button class="btn-sm" data-clear-f="ALL" style="margin-top:8px">Reset filters</button></div>'}
    </div>
  `;
}

function renderLotto() {
  const b = state.board;
  if (!b) return `<div class="empty">No board loaded for this date.</div>`;
  const rows = applyFilters(b.lotto || [], true);
  return `
    ${gameStripHtml()}
    <div class="sec-hd" style="margin-top:2px">
      <h2>★ Green Lottos · ${rows.length} Favorites</h2>
      <button class="btn-sm" data-open-filter="1">Filters &amp; Sort</button>
    </div>
    <div style="font-size:12px;color:var(--mu);margin:-4px 0 8px">
      Ranked <strong style="color:var(--lotto)">Favorite #1, #2, #3…</strong> by v12.13 plus-money &amp; alt-ladder value. Never mixed with 1–10 Graded Legs.
    </div>
    <div class="chips-row">
      <button class="chip ${state.f.stat === "ALL" && !state.f.blowOnly ? "on" : ""}" data-quick-lotto="all">All</button>
      <button class="chip ${state.f.blowOnly ? "on" : ""}" data-quick-lotto="blow">⚡ Blow Past Line</button>
      ${["PTS","3PM","REB","AST","PRA","STL"].map(st => `<button class="chip ${state.f.stat === st ? "on" : ""}" data-quick-lotto="${st}">${st}</button>`).join("")}
    </div>
    ${activeFilterChipsHtml()}
    <div class="grid-cards">
      ${rows.length ? rows.slice(0, 80).map(lt => lottoCardHtml(lt)).join("") : '<div class="empty">No Green Lottos match those filters.</div>'}
    </div>
  `;
}

function renderSlate() {
  const b = state.board;
  if (!b) return `<div class="empty">No board loaded for this date.</div>`;
  const games = b.games || [];
  const threes = b.threes || [];
  return `
    <div class="sec-hd" style="margin-top:2px"><h2>◫ Today's Slate (${games.length} Games)</h2></div>
    ${games.map(g => {
      const gLegs = (b.legs || []).filter(l => l.t === g.away || l.t === g.home).slice(0, 6);
      return `<div class="slate-card">
        <div class="slate-top">
          <span>${esc(g.away)} @ ${esc(g.home)}</span>
          <span class="num" style="color:var(--g);font-size:12.5px">${esc(g.time || "TBD")}</span>
        </div>
        <div class="slate-sub">
          ${g.home_weak ? `<span class="mpill"><strong>${esc(g.home)}</strong> weakest vs ${esc(g.home_weak.label)} (${g.home_weak.pts} PPG, #${g.home_weak.rk}/30)</span>` : ""}
          ${g.away_weak ? `<span class="mpill"><strong>${esc(g.away)}</strong> weakest vs ${esc(g.away_weak.label)} (${g.away_weak.pts} PPG, #${g.away_weak.rk}/30)</span>` : ""}
        </div>
        ${gLegs.length ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px">
          ${gLegs.map(l => `<button class="btn-sm" data-open-player="${esc(l.pid)}" data-player-name="${esc(l.n)}" data-stat="${esc(l.s)}" data-line="${l.l}" data-side="${esc(l.side)}">${esc(l.n)} · ${l.grade10.toFixed(1)}</button>`).join("")}
        </div>` : ""}
      </div>`;
    }).join("")}

    ${threes.length ? `
      <div class="sec-hd"><h2>🎯 3-Point Ladders (${threes.length})</h2></div>
      <div class="grid-cards">
        ${threes.map(ld => `<div class="card">
          <div class="card-top">
            ${avaHtml(ld.pid, ld.n)}
            <div class="who">
              <button class="pname-btn" data-open-player="${esc(ld.pid)}" data-player-name="${esc(ld.n)}" data-stat="3PM" data-line="${ld.main_line || 2.5}" data-side="OVER">${esc(ld.n)}</button>
              <div class="meta-line"><span>${esc(ld.t)} ${ld.h ? "vs" : "@"} ${esc(ld.o)}</span> · <span>L5 3PA: ${ld.tpa_l5 ?? "N/A"}</span> · <span>USG: ${ld.usg_l5 ?? "N/A"}%</span></div>
            </div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            ${(ld.rungs || []).map(r => `<span class="odds-pill ${r.p > 0 ? "plus" : ""} num">${r.l}+ 3PM (${fmtOdds(r.p)})</span>`).join("")}
          </div>
          ${l5StripHtml(ld.l5, ld.main_line || 2.5, "OVER")}
        </div>`).join("")}
      </div>
    ` : ""}
  `;
}

function renderInjuries() {
  const b = state.board;
  if (!b) return `<div class="empty">No board loaded for this date.</div>`;
  const bumps = b.inj_bumps || [];
  const injs = b.injuries || [];
  return `
    <div class="sec-hd" style="margin-top:2px"><h2>✚ Injuries &amp; Bench Beneficiary Splits</h2></div>
    <div style="font-size:12px;color:var(--mu);margin:-4px 0 10px">
      Real "Without [Injured Player]" splits computed from this season's game logs. Out/Doubtful players are never valid legs. Tap any player to open his Prop Hub.
    </div>
    ${bumps.length ? bumps.map(bm => `<div class="slate-card">
      <div class="slate-top">
        <button class="pname-btn" data-open-player="${esc(bm.pid)}" data-player-name="${esc(bm.n)}">${esc(bm.n)} <span class="mpill warn" style="margin-left:6px">${esc(bm.status)}</span></button>
        <span style="font-size:12px;color:var(--mu)">${esc(bm.t)}${bm.pos ? " · " + esc(bm.pos) : ""} · Missed ${bm.games_missed}g</span>
      </div>
      ${bm.note ? `<div style="font-size:12px;color:var(--mu);margin:4px 0 6px">${esc(bm.note)}</div>` : ""}
      <div style="font-size:10.5px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:var(--g);margin:6px 0 4px">Expected Bench / Rotation Beneficiaries (Without ${esc(bm.n)})</div>
      ${(bm.beneficiaries || []).slice(0, 5).map(bf => `<div class="bump-row">
        <div>
          <button class="pname-btn" style="font-size:13px" data-open-player="${esc(bf.pid)}" data-player-name="${esc(bf.n)}">${esc(bf.n)}</button>
          <span style="font-size:11px;color:var(--mu);margin-left:4px">${esc(bf.role)} · ${esc(bf.pos)}${bf.same_pos ? " · Same pos" : ""}</span>
        </div>
        <div class="num" style="text-align:right;font-size:12px">
          ${bf.n_wo > 0
            ? `<div><strong>${bf.min_wo}m</strong> (${bf.min_d >= 0 ? "+" : ""}${bf.min_d}m) · <strong>${bf.pts_wo} PTS</strong> (${bf.pts_d >= 0 ? "+" : ""}${bf.pts_d})</div><div style="font-size:10.5px;color:var(--mu)">${bf.n_wo}g without · norm ${bf.min_all}m / ${bf.pts_all} pts</div>`
            : `<div style="color:var(--mu)">N/A (0 games missed together)</div><div style="font-size:10.5px;color:var(--mu2)">norm ${bf.min_all}m / ${bf.pts_all} pts</div>`}
        </div>
      </div>`).join("")}
    </div>`).join("") : '<div class="empty">No Out/Doubtful impact splits found on this slate.</div>'}

    <details class="acc">
      <summary>All Listed Injuries (${injs.length})</summary>
      <div class="acc-body">
        ${injs.map(ij => `<div class="bump-row">
          <div>
            <button class="pname-btn" style="font-size:13px" data-open-player="${esc(ij.pid)}" data-player-name="${esc(ij.n)}">${esc(ij.n)}</button>
            <span style="font-size:11.5px;color:var(--mu)"> · ${esc(ij.t)}</span>
            <div style="font-size:11.5px;color:var(--mu2)">${esc(ij.note)}</div>
          </div>
          <span class="mpill ${isBadInj(ij.status) ? "warn" : ""}">${esc(ij.status)}</span>
        </div>`).join("")}
      </div>
    </details>
  `;
}

// ---- SEARCH & PLAYER PROP HUB ----
function getFilteredPlayerList() {
  const players = state.sdata ? state.sdata.players : [];
  if (state.az !== "ALL") return players.filter(p => (p[1] || "").toUpperCase().startsWith(state.az));
  return players;
}

function openPlayerHub(pid, name, stat = null, line = null, side = null) {
  state.tab = "search";
  const players = state.sdata ? state.sdata.players : [];
  let p = players.find(x => String(x[0]) === String(pid));
  if (!p && name) {
    const fn = fold(name);
    p = players.find(x => fold(x[1]) === fn) || matchPlayers(name, players)[0];
  }
  if (!p) { render(); return; }
  state.playerId = String(p[0]);
  state.pStat = stat || "PTS";
  state.pSide = (side || "OVER").toUpperCase();
  if (line !== null && line !== undefined && !Number.isNaN(Number(line))) {
    state.pLine = Number(line);
  } else {
    // Pick player's board main line for this stat, or median of L10
    const bProps = (state.board && state.board.player_props && state.board.player_props[state.playerId]) || [];
    const matchP = bProps.find(x => x.s === state.pStat) || bProps[0];
    if (matchP) {
      state.pStat = matchP.s;
      state.pLine = matchP.l;
    } else {
      const logs = (state.sdata.logs[state.playerId] || []).slice(0, 10).map(r => statVal(r, state.pStat));
      const avg = logs.length ? logs.reduce((a, b) => a + b, 0) / logs.length : 10;
      state.pLine = Math.max(0.5, Math.floor(avg) + 0.5);
    }
  }
  state.pVsOpp = false;
  state.pLoc = "ALL";
  state.pMin20 = false;
  state.acOpen = false;
  try {
    const u = new URL(location.href);
    u.searchParams.set("q", `${p[1]} ${state.pSide === "UNDER" ? "u " : ""}${state.pLine} ${state.pStat}`);
    history.replaceState(null, "", u.pathname + u.search);
  } catch (_) {}
  render();
  window.scrollTo({ top: 0, behavior: "instant" });
}

function flipPlayer(dir) {
  const list = getFilteredPlayerList();
  if (!list.length) return;
  const idx = list.findIndex(x => String(x[0]) === String(state.playerId));
  const next = list[(idx + dir + list.length) % list.length];
  if (next) openPlayerHub(next[0], next[1], state.pStat, null, "OVER");
}

function renderSearch() {
  if (!state.sdata) return `<div class="empty">Loading 4-season NBA player logs…</div>`;
  const players = state.sdata.players || [];
  const azLetters = ["ALL", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("")];
  const azHtml = `<div class="az-strip">${azLetters.map(L => `<button class="az-btn ${state.az === L ? "on" : ""}" data-az="${L}">${L}</button>`).join("")}</div>`;

  if (!state.playerId) {
    const list = getFilteredPlayerList().slice(0, 40);
    return `
      <div class="sec-hd" style="margin-top:2px"><h2>⌕ Search Any NBA Player &amp; Prop</h2></div>
      <div style="font-size:12.5px;color:var(--mu);margin:-4px 0 8px">Type above (e.g. <strong>harden 5 ast</strong>, <strong>jokic u 11.5 reb</strong>, <strong>sga pra 40</strong>) or browse A–Z below. Bench players included.</div>
      ${azHtml}
      <div class="grid-cards">
        ${list.map(p => `<button class="card" style="text-align:left" data-open-player="${p[0]}" data-player-name="${esc(p[1])}">
          <div class="card-top">
            ${avaHtml(p[0], p[1])}
            <div class="who">
              <div style="font-weight:800;font-size:14.5px">${esc(p[1])}</div>
              <div class="meta-line">${esc(ntm(p[2]))}${p[3] ? " · " + esc(p[3]) : ""}${p[4] ? ` · <span style="color:var(--red)">${esc(p[4])}</span>` : ""}</div>
            </div>
            <span style="color:var(--g);font-weight:800">Open →</span>
          </div>
        </button>`).join("")}
      </div>
    `;
  }

  const p = players.find(x => String(x[0]) === String(state.playerId));
  if (!p) { state.playerId = null; return renderSearch(); }
  const pid = String(p[0]);
  const name = p[1];
  const tm = ntm(p[2]);
  const pos = p[3] || "";
  const grp = pgroup(pos);
  const inj = p[4] || "";
  const injNote = p[5] || "";
  const badInj = isBadInj(inj);

  const curLogs = state.sdata.logs[pid] || [];
  const pvLogs = state.sdata.pv[pid] || [];
  const nxt = (state.sdata.next || {})[tm];
  const opp = nxt ? ntm(nxt.o) : "";
  const isHome = nxt ? !!nxt.h : true;
  const gameTime = nxt ? nxt.lab : "";

  // Expected defender + Opponent weakest position
  const defData = state.defenders || {};
  const expDef = (opp && grp && defData.by_team && defData.by_team[opp]) ? defData.by_team[opp][grp] : null;
  const oppWeak = (opp && defData.weakest) ? defData.weakest[opp] : null;
  const oppDefTeam = (state.sdata.teams || {})[opp];
  const oppStatPair = oppDefTeam ? ((grp && oppDefTeam.p && oppDefTeam.p[grp] && oppDefTeam.p[grp][state.pStat]) || (oppDefTeam.d && oppDefTeam.d[state.pStat])) : null;

  // All props for this player from board + search odds + default stats
  const boardProps = (state.board && state.board.player_props && state.board.player_props[pid]) || [];
  const propMap = new Map();
  for (const bp of boardProps) propMap.set(bp.s, bp);
  const pillStats = Array.from(new Set([...boardProps.map(x => x.s), "PTS", "REB", "AST", "3PM", "PRA", "PR", "PA", "RA", "STL", "BLK"]));

  // Build 4-season vs-opp pool
  const allVsOpp = [
    ...curLogs.filter(r => ntm(r[1]) === opp).map(r => ({ r, prior: null })),
    ...pvLogs.filter(r => ntm(r[1]) === opp).map(r => ({ r, prior: r[11] || "Prior" })),
  ];

  // Live 10k sim & JR Bot Hit % for active prop/line/side
  const activeSim = runSim10k(curLogs, allVsOpp.map(x => x.r), state.pStat, state.pLine, state.pSide);
  const activeBoardProp = propMap.get(state.pStat);
  let activePrice = null, activeBook = "";
  if (activeBoardProp && Math.abs(activeBoardProp.l - state.pLine) < 0.01) {
    activePrice = state.pSide === "OVER" ? activeBoardProp.ov : activeBoardProp.un;
    activeBook = state.pSide === "OVER" ? activeBoardProp.ov_b : activeBoardProp.un_b;
  }

  const isOver = state.pSide === "OVER";
  const isHit = (v) => isOver ? (v > state.pLine) : (v < state.pLine);
  const hitFrac = (arr) => {
    if (!arr.length) return null;
    const h = arr.filter(r => isHit(statVal(r, state.pStat))).length;
    return [h, arr.length];
  };

  // Filtered logs for chart
  let chartSource = state.pVsOpp
    ? allVsOpp.slice()
    : curLogs.map(r => ({ r, prior: null }));
  let locFallbackNote = "";
  if (state.pLoc === "HOME") {
    const f = chartSource.filter(x => x.r[2] === 1);
    if (f.length) chartSource = f;
    else if (state.pVsOpp && chartSource.length) locFallbackNote = "No Home games vs " + opp + " — showing all vs " + opp;
    else chartSource = f;
  } else if (state.pLoc === "AWAY") {
    const f = chartSource.filter(x => x.r[2] === 0);
    if (f.length) chartSource = f;
    else if (state.pVsOpp && chartSource.length) locFallbackNote = "No Away games vs " + opp + " — showing all vs " + opp;
    else chartSource = f;
  }
  if (state.pMin20) chartSource = chartSource.filter(x => Number(x.r[3]) >= 20);
  const winN = state.pWin === "L5" ? 5 : state.pWin === "L10" ? 10 : state.pWin === "L20" ? 20 : 999;
  const chartGames = chartSource.slice(0, winN).reverse();

  // Bottom numbers panel (follows Home/Away + 20+m filters)
  let baseForAvg = curLogs.slice();
  if (state.pLoc === "HOME") baseForAvg = baseForAvg.filter(r => r[2] === 1);
  if (state.pLoc === "AWAY") baseForAvg = baseForAvg.filter(r => r[2] === 0);
  if (state.pMin20) baseForAvg = baseForAvg.filter(r => Number(r[3]) >= 20);
  const l10AvgRows = baseForAvg.slice(0, 10);
  const avgCol = (idx) => l10AvgRows.length ? (l10AvgRows.reduce((a, r) => a + Number(r[idx] || 0), 0) / l10AvgRows.length).toFixed(1) : "—";
  const avgStatVal = l10AvgRows.length ? (l10AvgRows.reduce((a, r) => a + statVal(r, state.pStat), 0) / l10AvgRows.length).toFixed(1) : "—";

  const fL5 = hitFrac(baseForAvg.slice(0, 5));
  const fL10 = hitFrac(baseForAvg.slice(0, 10));
  const fL20 = hitFrac(baseForAvg.slice(0, 20));
  const fSeas = hitFrac(baseForAvg);
  const fVs = hitFrac(allVsOpp.map(x => x.r));

  const liveGrade = computeSearchGrade(activeSim.p, fL5, fL10, fVs, activePrice);
  const livePct = Math.round(activeSim.p * 1000) / 10;
  const ip = impProb(activePrice);
  const liveEv = (ip !== null && activePrice !== null) ? (activeSim.p * decOdds(activePrice) - 1) : null;

  // Bar chart layout (compact 148px height, line label pinned left)
  const vals = chartGames.map(x => statVal(x.r, state.pStat));
  const maxV = Math.max(state.pLine * 1.25, ...vals, 4);
  const linePct = Math.min(92, Math.max(8, (state.pLine / maxV) * 100));

  // Team injury / without splits for this player's team
  const teamBumps = ((state.board && state.board.inj_bumps) || []).filter(bm => bm.t === tm);
  const globalBumps = ((defData.wo_by_team || {})[tm] || []);
  const myBumps = teamBumps.length ? teamBumps : globalBumps;

  const saveId = `search|${pid}|${state.pStat}|${state.pLine}|${state.pSide}`;
  const saved = isSaved(saveId);

  const hoBox = (lbl, fr) => {
    if (!fr || !fr[1]) return `<div class="ho-box"><div class="hv" style="color:var(--mu)">N/A</div><div class="hk">${lbl}</div></div>`;
    const pct = (fr[0] / fr[1]) * 100;
    return `<div class="ho-box"><div class="hv ${hitClass(pct)} num">${fr[0]}/${fr[1]}</div><div class="hk">${lbl}</div></div>`;
  };

  return `
    <div id="phub-swipe">
      <div class="phub-head">
        <div class="phub-top">
          ${avaHtml(pid, name, "lg")}
          <div class="who">
            <div style="font-weight:900;font-size:16.5px;line-height:1.15">${esc(name)}</div>
            <div class="meta-line">
              <strong>${esc(tm)}</strong>${pos ? " · " + esc(pos) : ""}
              ${opp ? `<span class="ha-tag ${isHome ? "h" : ""}">${isHome ? "vs" : "@"} ${esc(opp)}</span>` : ""}
              ${gameTime ? `<span>${esc(gameTime)}</span>` : ""}
            </div>
          </div>
          <div class="swipe-nav">
            <button class="swipe-btn" data-flip="-1" title="Previous player">‹</button>
            <button class="swipe-btn" data-flip="1" title="Next player">›</button>
          </div>
        </div>
        ${badInj ? `<div class="banner err" style="margin:8px 0 0"><strong>${esc(inj.toUpperCase())} — No Leg:</strong> ${esc(injNote || "Player is Out/Doubtful and cannot be added to a slip.")}</div>` : ""}
        <div class="match-pills">
          ${oppStatPair ? `<span class="mpill">OPP Def: <strong>#${oppStatPair[1]}/30</strong> (${oppStatPair[0]} ${esc(state.pStat)}/g)</span>` : ""}
          ${expDef ? `<span class="mpill">Def: <strong>${esc(expDef.n)}</strong> (${esc(expDef.pos)}${expDef.dfg !== null ? `, ${expDef.dfg}% DFG ${expDef.diff >= 0 ? "+" : ""}${expDef.diff}%` : ""}) · Ind. Pts Allowed: N/A</span>` : ""}
          ${oppWeak ? `<span class="mpill">Weakest: <strong>${esc(oppWeak.txt)}</strong></span>` : ""}
        </div>
      </div>

      <div class="prop-pills">
        ${pillStats.map(st => {
          const bp = propMap.get(st);
          const ln = bp ? bp.l : (() => {
            const arr = curLogs.slice(0, 10).map(r => statVal(r, st));
            return arr.length ? Math.max(0.5, Math.floor(arr.reduce((a, b) => a + b, 0) / arr.length) + 0.5) : 0.5;
          })();
          const sP = (bp && bp.po !== null && bp.po !== undefined) ? bp.po : runSim10k(curLogs, allVsOpp.map(x => x.r), st, ln, "OVER").p;
          const pct = Math.round(sP * 100);
          const on = st === state.pStat;
          return `<button class="ppill ${on ? "on" : ""}" data-pick-stat="${st}" data-pick-line="${ln}">
            <span class="pt num">${st} ${bp ? ln : "(unlined)"}</span>
            <span class="ph ${hitClass(pct)} num">JR Bot ${pct}%</span>
          </button>`;
        }).join("")}
      </div>

      <div class="line-bar">
        <div class="ou-tog">
          <button class="${state.pSide === "OVER" ? "on" : ""}" data-set-side="OVER">OVER</button>
          <button class="${state.pSide === "UNDER" ? "on" : ""}" data-set-side="UNDER">UNDER</button>
        </div>
        <div class="stepper">
          <button data-step="-1" aria-label="Lower line">−</button>
          <span class="lval num">${state.pLine}</span>
          <button data-step="1" aria-label="Raise line">+</button>
        </div>
        <div class="live-metrics">
          <span class="jr-hit ${hitClass(livePct)} num">JR Bot ${livePct.toFixed(1)}%</span>
          <div class="g10 ${gradeClass(liveGrade)} num" style="height:32px;min-width:44px">
            <span class="n" style="font-size:13.5px">${liveGrade.toFixed(1)}</span>
            <span class="t">/10</span>
          </div>
          ${activePrice !== null ? `<span class="odds-pill num">${fmtOdds(activePrice)} ${esc(bkAbbr(activeBook))}</span>` : `<span class="odds-pill" style="color:var(--mu)">Odds unavailable</span>`}
          ${!badInj ? `<button class="btn-sm ${saved ? "saved" : "pri"}" data-save-search="1">${saved ? "✓ Saved" : "+ Save"}</button>` : ""}
        </div>
      </div>

      <div class="chart-card">
        <div class="chips-row" style="padding:0 0 6px">
          ${["L5","L10","L20","SEASON"].map(w => `<button class="chip ${state.pWin === w ? "on" : ""}" data-pwin="${w}">${w === "SEASON" ? "Season" : w}</button>`).join("")}
          <button class="chip ${state.pLoc === "ALL" ? "on" : ""}" data-ploc="ALL">All</button>
          <button class="chip ${state.pLoc === "HOME" ? "on" : ""}" data-ploc="HOME">Home</button>
          <button class="chip ${state.pLoc === "AWAY" ? "on" : ""}" data-ploc="AWAY">Away</button>
          ${opp ? `<button class="chip ${state.pVsOpp ? "on" : ""}" data-pvs="1">vs ${esc(opp)} (4yr)</button>` : ""}
          <button class="chip ${state.pMin20 ? "on" : ""}" data-pmin="1">20+m</button>
          <button class="chip" data-preset="1">Reset</button>
        </div>
        ${locFallbackNote ? `<div style="font-size:11.5px;color:var(--amb);margin-bottom:4px">${esc(locFallbackNote)}</div>` : ""}
        ${chartGames.length ? `
          <div class="chart-wrap">
            <div class="chart-line" style="bottom:${Math.round(linePct * 0.72 + 26)}px"><span class="chart-line-lbl num">${state.pLine}</span></div>
            ${chartGames.map(x => {
              const r = x.r;
              const v = statVal(r, state.pStat);
              const hit = isHit(v);
              const hPx = Math.max(6, Math.round((v / maxV) * 86));
              return `<div class="bar-col">
                <div class="bar-val num" style="color:${hit ? "var(--g)" : "var(--mu)"}">${v}</div>
                <div class="bar-rect ${hit ? "hit" : "miss"} ${x.prior ? "prior" : ""}" style="height:${hPx}px"></div>
                <div class="bar-meta num">
                  <div>${r[2] ? "vs" : "@"}${esc(ntm(r[1]))}</div>
                  <div class="bm-min">${r[3]}m</div>
                  <div>${esc(x.prior ? x.prior.slice(2) : fmtDate(r[0]))}</div>
                </div>
              </div>`;
            }).join("")}
          </div>
        ` : `<div class="empty" style="padding:14px">No games match these filters. <button class="btn-sm" data-preset="1" style="margin-left:6px">Reset</button></div>`}
      </div>

      <div class="num-panel">
        <div class="np-title">HIS LAST 10 GAMES${state.pLoc !== "ALL" ? " · " + state.pLoc : ""}${state.pMin20 ? " · 20+ MIN" : ""}</div>
        <div class="avg-grid">
          ${[["MIN",3],["PTS",4],["REB",5],["AST",6],["3PM",7],["STL",8],["BLK",9]].map(([k, ix]) => `
            <div class="avg-box ${state.pStat === k ? "hl" : ""}">
              <div class="av num">${avgCol(ix)}</div>
              <div class="ak">${k}</div>
            </div>
          `).join("")}
        </div>
        <div class="np-title">HOW OFTEN (${esc(state.pSide)} ${state.pLine} ${esc(state.pStat)})</div>
        <div class="ho-grid">
          ${hoBox("Last 5", fL5)}
          ${hoBox("Last 10", fL10)}
          ${hoBox("Last 20", fL20)}
          ${hoBox("Season", fSeas)}
          ${hoBox(opp ? "vs " + opp : "vs OPP", fVs)}
        </div>
        <div class="np-sum">${esc(name.split(" ")[0])} is averaging <strong>${avgStatVal} ${esc(state.pStat)}</strong> over his last ${l10AvgRows.length} games · 10k Sim: <strong>${livePct.toFixed(1)}%</strong>${liveEv !== null ? ` (${liveEv >= 0 ? "+" : ""}${(liveEv * 100).toFixed(1)}% EV)` : ""}.</div>
      </div>

      <details class="acc">
        <summary>Grade ${liveGrade.toFixed(1)}/10 Written Explanation</summary>
        <div class="acc-body">
          <p><strong>10k Simulation:</strong> Projects ${livePct.toFixed(1)}% hit probability (weighted mean ${activeSim.mean}, SD ${activeSim.sd})${ip !== null ? ` vs ${(ip * 100).toFixed(1)}% implied by ${fmtOdds(activePrice)} (${liveEv >= 0 ? "+" : ""}${(liveEv * 100).toFixed(1)}% EV)` : " · Odds unavailable for this custom line"}.</p>
          <p><strong>Recent Form:</strong> L5 ${fL5 ? fL5[0] + "/" + fL5[1] : "N/A"} · L10 ${fL10 ? fL10[0] + "/" + fL10[1] : "N/A"} · vs ${opp || "OPP"} ${fVs ? fVs[0] + "/" + fVs[1] : "N/A"}.</p>
          <p><strong>Matchup:</strong> ${opp ? `${isHome ? "Home vs" : "Away @"} ${opp}` : "No upcoming game scheduled"}${oppStatPair ? ` (#${oppStatPair[1]}/30 in ${state.pStat} allowed, ${oppStatPair[0]}/g)` : ""}.</p>
        </div>
      </details>

      <details class="acc">
        <summary>Team Injuries &amp; "Without [Injured Player]" Splits (${myBumps.length})</summary>
        <div class="acc-body">
          ${myBumps.length ? myBumps.map(bm => {
            const selfSplit = (bm.beneficiaries || []).find(x => String(x.pid) === pid);
            return `<div class="bump-row">
              <div>
                <strong>Without ${esc(bm.n)}</strong> (${esc(bm.status)}, ${bm.games_missed}g missed)
                ${selfSplit
                  ? (selfSplit.n_wo > 0
                    ? `<div style="color:var(--g)">${esc(name)}: <strong>${selfSplit.min_wo}m</strong> (${selfSplit.min_d >= 0 ? "+" : ""}${selfSplit.min_d}m) · <strong>${selfSplit.pts_wo} PTS</strong> (${selfSplit.pts_d >= 0 ? "+" : ""}${selfSplit.pts_d}) in ${selfSplit.n_wo}g without</div>`
                    : `<div>N/A (0 games missed together)</div>`)
                  : `<div>Top beneficiary: ${bm.beneficiaries && bm.beneficiaries[0] ? esc(bm.beneficiaries[0].n) : "N/A"}</div>`}
              </div>
            </div>`;
          }).join("") : "No Out/Doubtful teammates currently listed for " + esc(tm) + "."}
        </div>
      </details>

      <div class="sec-hd"><h2>Browse A–Z</h2></div>
      ${azHtml}
    </div>
  `;
}

function renderSaved() {
  const list = state.saved;
  if (!list.length) {
    return `<div class="empty"><h3>Your Saved Slip is empty</h3><p>Tap <strong>+ Save</strong> on any Graded Leg, Green Lotto, or Search prop to build your slip.</p></div>`;
  }
  // Combined independent probability & correlation checks
  let combP = 1;
  let hasAllP = true;
  const seenPlayers = new Map();
  const seenGames = new Map();
  for (const x of list) {
    if (x.sim_p) combP *= x.sim_p; else hasAllP = false;
    seenPlayers.set(x.n, (seenPlayers.get(x.n) || 0) + 1);
    if (x.g) seenGames.set(x.g, (seenGames.get(x.g) || 0) + 1);
  }
  const dupPlayers = [...seenPlayers.entries()].filter(([, c]) => c > 1).map(([n]) => n);
  const dupGames = [...seenGames.entries()].filter(([, c]) => c > 1).length;

  return `
    <div class="sec-hd" style="margin-top:2px">
      <h2>▤ Saved Slip (${list.length} Legs)</h2>
      <button class="btn-sm" data-clear-saved="1">Clear Slip</button>
    </div>
    <div class="summary-strip" style="grid-template-columns:repeat(3,1fr)">
      <div class="stat-tile"><div class="v num">${list.length}</div><div class="k">Legs</div></div>
      <div class="stat-tile"><div class="v num">${hasAllP ? (combP * 100).toFixed(1) + "%" : "N/A"}</div><div class="k">Indep. Hit %</div></div>
      <div class="stat-tile"><div class="v num">${hasAllP ? probToAmerican(combP) : "N/A"}</div><div class="k">Fair Odds</div></div>
    </div>
    ${dupPlayers.length ? `<div class="banner err">⚠ Same-player correlation: ${esc(dupPlayers.join(", "))} appears multiple times. Avoid stacked rungs of the same player.</div>` : ""}
    ${dupGames > 0 ? `<div class="banner">ℹ ${dupGames} same-game group(s) detected — independent probability assumes legs are uncorrelated.</div>` : ""}
    <div class="grid-cards">
      ${list.map(x => `<div class="card ${x.isLotto ? "lotto-card" : ""}">
        <div class="card-top">
          ${avaHtml(x.pid, x.n)}
          <div class="who">
            <button class="pname-btn" data-open-player="${esc(x.pid || "")}" data-player-name="${esc(x.n)}" data-stat="${esc(x.s)}" data-line="${x.l}" data-side="${esc(x.side)}">${esc(x.n)}</button>
            <div class="meta-line">${esc(x.t)} ${x.h ? "vs" : "@"} ${esc(x.o)}</div>
          </div>
          ${x.isLotto
            ? `<div class="fav-badge num">★ Favorite #${x.rank}</div>`
            : `<div class="g10 ${gradeClass(x.grade10)} num"><span class="n">${Number(x.grade10).toFixed(1)}</span><span class="t">/10</span></div>`}
        </div>
        <div class="prop-row">
          <div class="prop-main num"><span class="side ${x.side === "UNDER" ? "u" : ""}">${esc(x.side)}</span> ${x.l} ${esc(x.s)}</div>
          <div style="display:flex;gap:6px;align-items:center">
            ${jrHitBadge(x.sim_p)}
            <span class="odds-pill ${x.price > 0 ? "plus" : ""} num">${fmtOdds(x.price)}</span>
          </div>
        </div>
        <div class="card-acts">
          <button class="btn-sm" data-rm-saved="${esc(x.id)}" style="margin-left:auto;color:var(--red)">Remove</button>
        </div>
      </div>`).join("")}
    </div>
  `;
}

function renderGuide() {
  return `
    <div class="sec-hd" style="margin-top:2px"><h2>? Left Menu Guide &amp; How JrPickz v2 Works</h2></div>
    <div class="guide-grid" style="margin-bottom:14px">
      ${MENU.map(m => `<button class="guide-item" data-go-tab="${m.id}" style="text-align:left">
        <div class="guide-ic">${m.ic}</div>
        <div><h4>${esc(m.label)}</h4><p>${esc(m.desc)}</p></div>
      </button>`).join("")}
    </div>
    <div class="reason-blk">
      <div class="rk">Two Output Types — Never Mixed</div>
      <div class="rv"><strong>Graded Legs (1.0–10.0)</strong> score standard lined props directly from the v12.13 board composite (disp_score / 10). <strong>Green Lottos (★ Favorite #1, #2, #3…)</strong> rank plus-money and alt-ladder plays separately by v12.13 lotto value and are never given a 1–10 grade.</div>
    </div>
    <div class="reason-blk">
      <div class="rk">Live JR Bot Hit % &amp; Line Stepper</div>
      <div class="rv">Tap any player name anywhere on the site to open his Player Prop Hub. Every prop shows a live <strong>JR Bot Hit %</strong>. Tap <strong>−</strong> or <strong>+</strong> to move the line and watch the 10k-sim hit % and 1–10 grade update immediately.</div>
    </div>
    <div class="reason-blk">
      <div class="rk">Data Sources &amp; Integrity</div>
      <div class="rv">All game logs, 4-season vs-opponent history, team defense vs position, and individual defender DFG% come live from stats.nba.com. Out, Doubtful, and Inactive players are flagged and blocked from slips. Missing prices display "Odds unavailable" — never guessed.</div>
    </div>
  `;
}

// ---- SHELL & MODALS ----
function renderFilterSheet() {
  if (!state.filterOpen) return "";
  const b = state.board;
  const teams = Array.from(new Set((b?.games || []).flatMap(g => [g.away, g.home]))).sort();
  const f = state.f;
  return `<div class="sheet-bg open" data-close-sheet="filter">
    <div class="sheet" onclick="event.stopPropagation()">
      <div class="sheet-hd">
        <h3>Filters &amp; Sort</h3>
        <button class="sb-close" data-close-sheet="filter">✕</button>
      </div>
      <div class="fgrp">
        <label>Sort By</label>
        <select id="f-sort">
          <option value="default" ${f.sort === "default" ? "selected" : ""}>Default (Model Rank)</option>
          <option value="grade" ${f.sort === "grade" ? "selected" : ""}>Highest Grade (1–10)</option>
          <option value="ev" ${f.sort === "ev" ? "selected" : ""}>Highest Edge / EV</option>
          <option value="odds" ${f.sort === "odds" ? "selected" : ""}>Best Payout Odds</option>
          <option value="az" ${f.sort === "az" ? "selected" : ""}>Player A–Z</option>
        </select>
      </div>
      <div class="fgrp">
        <label>Game</label>
        <select id="f-game">
          <option value="ALL">All Games</option>
          ${(b?.games || []).map(g => `<option value="${esc(g.id)}" ${activeGameId() === g.id ? "selected" : ""}>${esc(g.away)} @ ${esc(g.home)}${g.time ? " · " + esc(shortTime(g.time)) : ""}</option>`).join("")}
        </select>
      </div>
      <div class="fgrp">
        <label>Team</label>
        <select id="f-team">
          <option value="ALL">All Teams</option>
          ${teams.map(t => `<option value="${t}" ${f.team === t ? "selected" : ""}>${t}</option>`).join("")}
        </select>
      </div>
      <div class="fgrp">
        <label>Position</label>
        <select id="f-pos">
          <option value="ALL">All Positions</option>
          <option value="G" ${f.pos === "G" ? "selected" : ""}>Guards (G)</option>
          <option value="F" ${f.pos === "F" ? "selected" : ""}>Forwards (F)</option>
          <option value="C" ${f.pos === "C" ? "selected" : ""}>Centers (C)</option>
        </select>
      </div>
      <div class="fgrp">
        <label>Prop Type</label>
        <select id="f-stat">
          <option value="ALL">All Props</option>
          ${STAT_KEYS.map(s => `<option value="${s}" ${f.stat === s ? "selected" : ""}>${s}</option>`).join("")}
        </select>
      </div>
      <div class="fgrp">
        <label>Min Grade (Graded Legs): <strong id="f-mg-lbl">${f.minGrade}</strong></label>
        <input id="f-mg" type="range" min="0" max="9" step="0.5" value="${f.minGrade}">
      </div>
      <div class="fgrp" style="display:flex;align-items:center;gap:8px">
        <input id="f-blow" type="checkbox" style="width:20px;height:20px" ${f.blowOnly ? "checked" : ""}>
        <label for="f-blow" style="margin:0;cursor:pointer">⚡ Expected to Blow Past Line only</label>
      </div>
      <div style="display:flex;gap:8px;margin-top:14px">
        <button class="btn-sm" data-clear-f="ALL" style="flex:1;justify-content:center;height:40px">Reset</button>
        <button class="btn-sm pri" id="f-apply" style="flex:2;justify-content:center;height:40px">Apply Filters</button>
      </div>
    </div>
  </div>`;
}

function renderWhyModal() {
  const m = state.modalItem;
  if (!m) return "";
  const isLotto = !!m.isLotto;
  const r = m.reason || {};
  return `<div class="sheet-bg open" data-close-sheet="modal">
    <div class="sheet" onclick="event.stopPropagation()">
      <div class="sheet-hd">
        <div>
          <h3>${esc(m.n)} · ${esc(m.side)} ${m.l} ${esc(m.s)}</h3>
          <div style="font-size:12px;color:var(--mu)">${isLotto ? `★ Green Lotto Favorite #${m.rank}` : `Graded Leg ${m.grade10.toFixed(1)}/10 (v12.13 ${esc(m.v12_let)})`} · ${fmtOdds(m.price)} ${esc(m.book)}</div>
        </div>
        <button class="sb-close" data-close-sheet="modal">✕</button>
      </div>
      ${isLotto ? `
        <div class="reason-blk"><div class="rk">Why Favorited #${m.rank}</div><div class="rv">${esc(r.why)}</div></div>
        <div class="reason-blk"><div class="rk">What Has to Hit</div><div class="rv">${esc(r.must_hit)}</div></div>
        <div class="reason-blk"><div class="rk">Where the Value Is</div><div class="rv">${esc(r.value)}</div></div>
        <div class="reason-blk"><div class="rk">Main Risk</div><div class="rv">${esc(r.risk)}</div></div>
        ${r.parts && r.parts.length ? `<div class="reason-blk"><div class="rk">v12.13 Model Breakdown</div><div class="rv">${r.parts.map(x => `<div>• ${esc(x)}</div>`).join("")}</div></div>` : ""}
      ` : `
        <div class="reason-blk"><div class="rk">10k Sim &amp; Edge</div><div class="rv">${esc(r.sim)}</div></div>
        <div class="reason-blk"><div class="rk">Recent Form (L5 / L10 / vs OPP)</div><div class="rv">${esc(r.form)}</div></div>
        <div class="reason-blk"><div class="rk">Matchup &amp; Defense</div><div class="rv">${esc(r.matchup)}</div></div>
        <div class="reason-blk"><div class="rk">Minutes &amp; Injury Context</div><div class="rv">${esc(r.context)}</div></div>
        <div class="reason-blk"><div class="rk">What Pulled the Grade</div><div class="rv">${esc(r.verdict)}</div></div>
      `}
      <button class="btn-sm pri" style="width:100%;justify-content:center;height:40px;margin-top:6px" data-open-player="${esc(m.pid || "")}" data-player-name="${esc(m.n)}" data-stat="${esc(m.s)}" data-line="${m.l}" data-side="${esc(m.side)}">Open Full Player Chart &amp; Props →</button>
    </div>
  </div>`;
}

function renderAcBox() {
  if (!state.acOpen || !state.sq.trim() || !state.sdata) return "";
  const parsed = parseQuery(state.sq, state.sdata.players || []);
  const matches = parsed ? parsed.matches.slice(0, 12) : [];
  if (!matches.length) return `<div class="ac-box open"><div style="padding:12px;color:var(--mu);font-size:13px">No player matches "${esc(state.sq)}"</div></div>`;
  const groups = groupSimilarNames(matches);
  return `<div class="ac-box open">
    ${groups.map(([gLbl, arr]) => `
      <div class="ac-grp">${esc(gLbl)}</div>
      ${arr.map(p => `<button class="ac-row" data-ac-pid="${p[0]}" data-ac-name="${esc(p[1])}">
        ${avaHtml(p[0], p[1])}
        <div>
          <div class="nm">${esc(p[1])}</div>
          <div class="sub">${esc(ntm(p[2]))}${p[3] ? " · " + esc(p[3]) : ""}${p[4] ? " · " + esc(p[4]) : ""}${parsed && parsed.stat ? ` · Search ${parsed.side} ${parsed.line ?? ""} ${parsed.stat}` : ""}</div>
        </div>
      </button>`).join("")}
    `).join("")}
  </div>`;
}

function render() {
  const c = state.board?.counts || {};
  const _pc = state.board?.parlays?.counts || {};
  const counts = { legs: c.graded_legs, lotto: c.lotto_favorites, parlays: ((_pc.regular || 0) + (_pc.lotto || 0) + (_pc.threes_regular || 0) + (_pc.threes_lotto || 0)) || "", slate: c.games, injuries: c.inj_bumps, saved: state.saved.length };

  let bodyHtml = "";
  if (state.loading) bodyHtml = `<div class="empty">Loading JrPickz v2 board…</div>`;
  else if (state.error) bodyHtml = `<div class="banner err">${esc(state.error)}</div>`;
  else if (state.tab === "home") bodyHtml = renderHome();
  else if (state.tab === "legs") bodyHtml = renderLegs();
  else if (state.tab === "lotto") bodyHtml = renderLotto();
  else if (state.tab === "parlays") bodyHtml = renderParlays();
  else if (state.tab === "slate") bodyHtml = renderSlate();
  else if (state.tab === "injuries") bodyHtml = renderInjuries();
  else if (state.tab === "search") bodyHtml = renderSearch();
  else if (state.tab === "saved") bodyHtml = renderSaved();
  else if (state.tab === "guide") bodyHtml = renderGuide();

  appEl.innerHTML = `
    <div class="shell">
      <div class="scrim ${state.drawerOpen ? "open" : ""}" data-close-drawer="1"></div>
      <aside class="sidebar ${state.drawerOpen ? "open" : ""}">
        <div class="sb-brand">
          <div class="brand-mark"><span class="brand-dot"></span>JRPICKZ v2</div>
          <button class="sb-close" data-close-drawer="1" aria-label="Close menu">✕</button>
        </div>
        <nav class="sb-nav">
          ${MENU.map(m => `<button class="sb-item ${state.tab === m.id ? "on" : ""}" data-go-tab="${m.id}">
            <span class="ic">${m.ic}</span>
            <span>${esc(m.label)}</span>
            ${counts[m.id] ? `<span class="cnt num">${counts[m.id]}</span>` : ""}
          </button>`).join("")}
        </nav>
        <div class="sb-foot">
          Engine: v12.13 (untouched)<br>
          Auto-updates 9a / 3p / 10p ET
        </div>
      </aside>

      <div class="main-col">
        <header class="topbar">
          <div class="top-in">
            <div class="top-row1">
              <button class="menu-btn" data-open-drawer="1" aria-label="Open menu">☰</button>
              <button class="brand-mark" data-go-tab="home"><span class="brand-dot"></span>JRPICKZ</button>
              <div class="day-pills">
                <button class="day-pill ${state.dayKey === "today" ? "on" : ""}" data-day="today">Today</button>
                <button class="day-pill ${state.dayKey === "tomorrow" ? "on" : ""}" data-day="tomorrow">Tomorrow</button>
              </div>
              <button class="filt-btn saved-top ${state.tab === "saved" ? "on" : ""}" data-go-tab="saved" aria-label="Saved Slip">▤<span class="saved-lbl"> Saved</span>${state.saved.length ? `<span class="bdg num">${state.saved.length}</span>` : ""}</button>
              <button class="filt-btn ${hasActiveFilters() ? "has" : ""}" data-open-filter="1" aria-label="Filters & Sort">⚙<span class="filt-lbl"> Filter</span></button>
            </div>
            <div class="top-search">
              <input id="q-in" type="search" autocomplete="off" placeholder="Search any player or prop (e.g. harden 5 ast, sga pra 40)…" value="${esc(state.sq)}">
              ${state.sq ? `<button class="sclr" id="q-clr" aria-label="Clear">✕</button>` : ""}
              <button class="sgo" id="q-go">Go</button>
              ${renderAcBox()}
            </div>
          </div>
        </header>

        <main class="page">
          ${state.fallbackMsg ? `<div class="banner"><span>${esc(state.fallbackMsg)}</span></div>` : ""}
          ${bodyHtml}
          <div class="rg-foot">21+ only. Bet what you can afford to lose. Data from v12.13 &amp; stats.nba.com.</div>
        </main>
      </div>
    </div>

    <nav class="bot-bar" aria-label="Quick navigation">
      ${[
        ["home","⌂","Home"], ["legs","◎","Legs"], ["lotto","★","Lotto"], ["parlays","◈","Parlays"], ["search","⌕","Search"],
      ].map(([id, ic, lbl]) => `<button class="bot-tab ${state.tab === id ? "on" : ""}" data-go-tab="${id}">
        <span class="bi">${ic}</span><span>${lbl}</span>
      </button>`).join("")}
    </nav>

    ${renderFilterSheet()}
    ${renderWhyModal()}
  `;

  bindEvents();
}

function submitSearchText(txt) {
  state.sq = txt;
  state.acOpen = false;
  if (!state.sdata) return;
  const parsed = parseQuery(txt, state.sdata.players || []);
  if (parsed && parsed.player) {
    openPlayerHub(parsed.player[0], parsed.player[1], parsed.stat, parsed.line, parsed.side);
  } else {
    state.tab = "search";
    state.playerId = null;
    render();
  }
}

// Card L5 split toggles: delegated once so in-place swaps keep working
appEl.addEventListener("click", (e) => {
  const b = e.target.closest && e.target.closest("[data-split]");
  if (!b || !appEl.contains(b)) return;
  e.stopPropagation();
  const id = b.dataset.splitId;
  const item = findCardItem(id);
  const block = b.closest(".split-block");
  if (!item || !block) return;
  state.splits[id] = b.dataset.split;
  block.outerHTML = splitBlockHtml(item);
});

function bindEvents() {
  const qIn = document.getElementById("q-in");
  if (qIn) {
    qIn.oninput = (e) => {
      state.sq = e.target.value;
      state.acOpen = !!state.sq.trim();
      const box = qIn.parentNode.querySelector(".ac-box");
      if (box) box.remove();
      if (state.acOpen) qIn.parentNode.insertAdjacentHTML("beforeend", renderAcBox());
      bindAcClicks();
    };
    qIn.onkeydown = (e) => {
      if (e.key === "Enter") { e.preventDefault(); submitSearchText(qIn.value); }
      if (e.key === "Escape") { state.acOpen = false; render(); }
    };
  }
  const qGo = document.getElementById("q-go");
  if (qGo) qGo.onclick = () => submitSearchText(qIn ? qIn.value : state.sq);
  const qClr = document.getElementById("q-clr");
  if (qClr) qClr.onclick = () => { state.sq = ""; state.acOpen = false; render(); };

  bindAcClicks();

  appEl.querySelectorAll("[data-open-drawer]").forEach(b => b.onclick = () => { state.drawerOpen = true; render(); });
  appEl.querySelectorAll("[data-close-drawer]").forEach(b => b.onclick = () => { state.drawerOpen = false; render(); });
  appEl.querySelectorAll("[data-pcat]").forEach(b => b.onclick = () => { state.pf.cat = b.dataset.pcat; render(); });
  appEl.querySelectorAll("[data-psort]").forEach(b => b.onclick = () => { state.pf.sort = b.dataset.psort; render(); });
  appEl.querySelectorAll("[data-save-parlay]").forEach(b => b.onclick = () => {
    const pz = findParlay(b.dataset.saveParlay);
    if (!pz) return;
    const lotto = isLottoParlay(pz);
    const legs = pz.legs || [];
    if (parlaySavedAll(pz)) {
      const ids = new Set(legs.map(l => l.id));
      state.saved = state.saved.filter(x => !ids.has(x.id));
    } else {
      for (const l of legs) {
        if (isSaved(l.id)) continue;
        const full = (lotto ? (state.board?.lotto || []) : (state.board?.legs || [])).find(x => x.id === l.id);
        state.saved.push({ ...(full || l), isLotto: lotto });
      }
    }
    persistSaved(state.saved);
    render();
  });
  appEl.querySelectorAll("[data-copy-parlay]").forEach(b => b.onclick = () => {
    const pz = findParlay(b.dataset.copyParlay);
    if (!pz) return;
    copyText(parlaySlipText(pz)).then(() => toastMsg("Slip copied ✓")).catch(() => toastMsg("Copy failed"));
  });
  appEl.querySelectorAll("[data-go-tab]").forEach(b => b.onclick = () => {
    state.tab = b.dataset.goTab; state.drawerOpen = false; render(); window.scrollTo(0, 0);
  });
  appEl.querySelectorAll("[data-go-blow]").forEach(b => b.onclick = () => {
    state.tab = "legs"; state.f.blowOnly = true; render(); window.scrollTo(0, 0);
  });
  appEl.querySelectorAll("[data-day]").forEach(b => b.onclick = () => switchDay(b.dataset.day));
  appEl.querySelectorAll("[data-game-pill]").forEach(b => b.onclick = () => {
    const id = b.dataset.gamePill;
    const strip = b.closest(".game-strip");
    const sx = strip ? strip.scrollLeft : 0;
    if (id === "ALL" || activeGameId() === id) { state.f.game = "ALL"; state.f.team = "ALL"; }
    else { state.f.game = id; state.f.team = "ALL"; }
    render();
    const ns = appEl.querySelector(".game-strip");
    if (ns) ns.scrollLeft = sx;
  });
  appEl.querySelectorAll("[data-open-filter]").forEach(b => b.onclick = () => { state.filterOpen = true; render(); });
  appEl.querySelectorAll("[data-close-sheet]").forEach(b => b.onclick = () => {
    if (b.dataset.closeSheet === "filter") state.filterOpen = false;
    else state.modalItem = null;
    render();
  });

  appEl.querySelectorAll("[data-open-player]").forEach(b => b.onclick = () => {
    state.modalItem = null; state.drawerOpen = false;
    openPlayerHub(b.dataset.openPlayer, b.dataset.playerName, b.dataset.stat || null, b.dataset.line || null, b.dataset.side || null);
  });

  appEl.querySelectorAll("[data-why-leg]").forEach(b => b.onclick = () => {
    const leg = (state.board?.legs || []).find(x => x.id === b.dataset.whyLeg);
    if (leg) { state.modalItem = { ...leg, isLotto: false }; render(); }
  });
  appEl.querySelectorAll("[data-why-lotto]").forEach(b => b.onclick = () => {
    const lt = (state.board?.lotto || []).find(x => x.id === b.dataset.whyLotto);
    if (lt) { state.modalItem = { ...lt, isLotto: true }; render(); }
  });

  appEl.querySelectorAll("[data-save-leg]").forEach(b => b.onclick = () => {
    const leg = (state.board?.legs || []).find(x => x.id === b.dataset.saveLeg);
    if (leg) toggleSave({ ...leg, isLotto: false });
  });
  appEl.querySelectorAll("[data-save-lotto]").forEach(b => b.onclick = () => {
    const lt = (state.board?.lotto || []).find(x => x.id === b.dataset.saveLotto);
    if (lt) toggleSave({ ...lt, isLotto: true });
  });
  appEl.querySelectorAll("[data-save-search]").forEach(b => b.onclick = () => {
    const p = (state.sdata?.players || []).find(x => String(x[0]) === String(state.playerId));
    if (!p || isBadInj(p[4])) return;
    const tm = ntm(p[2]);
    const nxt = (state.sdata.next || {})[tm];
    const opp = nxt ? ntm(nxt.o) : "";
    const curLogs = state.sdata.logs[state.playerId] || [];
    const vsLogs = curLogs.filter(r => ntm(r[1]) === opp);
    const sim = runSim10k(curLogs, vsLogs, state.pStat, state.pLine, state.pSide);
    const g10 = computeSearchGrade(sim.p, null, null, null, null);
    toggleSave({
      id: `search|${state.playerId}|${state.pStat}|${state.pLine}|${state.pSide}`,
      pid: state.playerId, n: p[1], t: tm, o: opp, h: nxt ? !!nxt.h : true,
      s: state.pStat, side: state.pSide, l: state.pLine, price: null, book: "",
      grade10: g10, sim_p: sim.p, isLotto: false,
    });
  });
  appEl.querySelectorAll("[data-rm-saved]").forEach(b => b.onclick = () => {
    state.saved = state.saved.filter(x => x.id !== b.dataset.rmSaved);
    persistSaved(state.saved); render();
  });
  appEl.querySelectorAll("[data-clear-saved]").forEach(b => b.onclick = () => {
    state.saved = []; persistSaved([]); render();
  });

  appEl.querySelectorAll("[data-quick-leg]").forEach(b => b.onclick = () => {
    const k = b.dataset.quickLeg;
    if (k === "all") { state.f.minGrade = 0; state.f.blowOnly = false; state.f.side = "ALL"; }
    else if (k === "elite") state.f.minGrade = state.f.minGrade === 8 ? 0 : 8;
    else if (k === "blow") state.f.blowOnly = !state.f.blowOnly;
    else if (k === "over") state.f.side = state.f.side === "OVER" ? "ALL" : "OVER";
    else if (k === "under") state.f.side = state.f.side === "UNDER" ? "ALL" : "UNDER";
    render();
  });
  appEl.querySelectorAll("[data-quick-lotto]").forEach(b => b.onclick = () => {
    const k = b.dataset.quickLotto;
    if (k === "all") { state.f.stat = "ALL"; state.f.blowOnly = false; }
    else if (k === "blow") state.f.blowOnly = !state.f.blowOnly;
    else state.f.stat = state.f.stat === k ? "ALL" : k;
    render();
  });
  appEl.querySelectorAll("[data-clear-f]").forEach(b => b.onclick = () => {
    const k = b.dataset.clearF;
    if (k === "ALL") state.f = { team: "ALL", pos: "ALL", stat: "ALL", minGrade: 0, blowOnly: false, side: "ALL", sort: "default", game: "ALL" };
    else if (k === "minGrade") state.f.minGrade = 0;
    else if (k === "blowOnly") state.f.blowOnly = false;
    else if (k === "sort") state.f.sort = "default";
    else if (k === "game") { state.f.game = "ALL"; state.f.team = "ALL"; }
    else if (k === "team") { state.f.team = "ALL"; state.f.game = "ALL"; }
    else state.f[k] = "ALL";
    state.filterOpen = false;
    render();
  });

  const mg = document.getElementById("f-mg");
  if (mg) mg.oninput = () => { const l = document.getElementById("f-mg-lbl"); if (l) l.textContent = mg.value; };
  const fApply = document.getElementById("f-apply");
  if (fApply) fApply.onclick = () => {
    state.f.sort = document.getElementById("f-sort").value;
    state.f.team = document.getElementById("f-team").value;
    const fg = document.getElementById("f-game");
    if (fg) {
      state.f.game = fg.value || "ALL";
      // If the chosen team isn't in the chosen game, follow the team (never show an impossible combo)
      if (state.f.team !== "ALL" && state.f.game !== "ALL") {
        const g = (state.board?.games || []).find(x => x.id === state.f.game);
        if (g && g.away !== state.f.team && g.home !== state.f.team) state.f.game = "ALL";
      }
    }
    state.f.pos = document.getElementById("f-pos").value;
    state.f.stat = document.getElementById("f-stat").value;
    state.f.minGrade = parseFloat(document.getElementById("f-mg").value) || 0;
    state.f.blowOnly = document.getElementById("f-blow").checked;
    state.filterOpen = false;
    render();
  };

  // Search Player Hub controls
  appEl.querySelectorAll("[data-pick-stat]").forEach(b => b.onclick = () => {
    state.pStat = b.dataset.pickStat;
    state.pLine = parseFloat(b.dataset.pickLine) || 0.5;
    render();
  });
  appEl.querySelectorAll("[data-set-side]").forEach(b => b.onclick = () => { state.pSide = b.dataset.setSide; render(); });
  appEl.querySelectorAll("[data-step]").forEach(b => b.onclick = () => {
    state.pLine = Math.max(0.5, Math.round((state.pLine + parseFloat(b.dataset.step)) * 10) / 10);
    render();
  });
  appEl.querySelectorAll("[data-pwin]").forEach(b => b.onclick = () => { state.pWin = b.dataset.pwin; render(); });
  appEl.querySelectorAll("[data-ploc]").forEach(b => b.onclick = () => { state.pLoc = b.dataset.ploc; render(); });
  appEl.querySelectorAll("[data-pvs]").forEach(b => b.onclick = () => { state.pVsOpp = !state.pVsOpp; render(); });
  appEl.querySelectorAll("[data-pmin]").forEach(b => b.onclick = () => { state.pMin20 = !state.pMin20; render(); });
  appEl.querySelectorAll("[data-preset]").forEach(b => b.onclick = () => {
    state.pWin = "L10"; state.pLoc = "ALL"; state.pVsOpp = false; state.pMin20 = false; render();
  });
  appEl.querySelectorAll("[data-flip]").forEach(b => b.onclick = () => flipPlayer(parseInt(b.dataset.flip, 10)));
  appEl.querySelectorAll("[data-az]").forEach(b => b.onclick = () => { state.az = b.dataset.az; state.playerId = null; render(); });

  const swipeEl = document.getElementById("phub-swipe");
  if (swipeEl) {
    swipeEl.ontouchstart = (e) => { touchStartX = e.changedTouches[0].clientX; };
    swipeEl.ontouchend = (e) => {
      if (touchStartX === null) return;
      const dx = e.changedTouches[0].clientX - touchStartX;
      touchStartX = null;
      if (Math.abs(dx) > 65) flipPlayer(dx < 0 ? 1 : -1);
    };
  }
}

function bindAcClicks() {
  appEl.querySelectorAll("[data-ac-pid]").forEach(b => b.onclick = () => {
    const parsed = parseQuery(state.sq, state.sdata.players || []);
    openPlayerHub(b.dataset.acPid, b.dataset.acName, parsed?.stat || null, parsed?.line ?? null, parsed?.side || null);
  });
}

window.addEventListener("keydown", (e) => {
  if (state.tab === "search" && state.playerId && document.activeElement?.tagName !== "INPUT") {
    if (e.key === "ArrowRight") flipPlayer(1);
    if (e.key === "ArrowLeft") flipPlayer(-1);
  }
});

async function switchDay(dayKey) {
  state.dayKey = dayKey;
  state.f.game = "ALL";
  state.splits = {};
  state.loading = true;
  state.error = "";
  render();
  try {
    const res = await loadInitialDay(dayKey);
    state.date = res.date;
    state.today = res.today;
    state.tomorrow = res.tomorrow;
    state.avail = res.avail;
    state.board = res.board;
    state.fallbackMsg = res.fallbackMsg;
  } catch (e) {
    state.error = "Failed to load board: " + e.message;
  } finally {
    state.loading = false;
    render();
  }
}

async function boot() {
  startMidnightWatcher();
  render();
  try {
    const [dayRes, sdata, defenders] = await Promise.all([
      loadInitialDay("today"),
      loadSearchData().catch(() => null),
      loadDefenders().catch(() => null),
    ]);
    state.date = dayRes.date;
    state.today = dayRes.today;
    state.tomorrow = dayRes.tomorrow;
    state.avail = dayRes.avail;
    state.board = dayRes.board;
    state.fallbackMsg = dayRes.fallbackMsg;
    state.sdata = sdata;
    state.defenders = defenders;
    state.loading = false;

    const params = new URLSearchParams(location.search);
    const q = params.get("q");
    if (q && sdata) {
      state.sq = q;
      submitSearchText(q);
      return;
    }
  } catch (e) {
    state.error = "Load error: " + e.message;
    state.loading = false;
  }
  render();
}

boot();
