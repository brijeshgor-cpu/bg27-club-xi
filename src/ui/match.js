// Live match centre. Drives the engine phase by phase and shows only what the engine produced: the scoreline,
// momentum, statistics, commentary and highlights all read the same revealed events. Three clocks are kept apart:
// the engine (a five-minute phase is simulated when it starts), the match clock (one match minute a second at 1×)
// and the highlight clock (its own fixed pace, whatever the match speed). Highlights never change a result.
import * as C from '../core/career.js';
import { createMatch, step, finish, userSub, userTactics, userShape, userFill, commentary } from '../core/engine.js';
import { FORMATIONS, FORMATION_NAMES, roleRating, familiarity, CUSTOM, formationLabel, ZONE_OF, placeIn, POS_LABEL } from '../core/player.js';
import { OPTIONS, RUNS, RUN_FOR, runOf } from '../core/tactics.js';
import { managerReview } from '../core/review.js';
import { indexEvents, momentumBars, momentumSummary, markers, laneShares } from '../core/momentum.js';
import { livePlayers, insights, pauseReason, pauseWorthy } from '../core/assistant.js';
import { setPref } from '../core/save.js';
import { bestBench } from '../core/ai.js';
import { shotMapBlock, zonesHtml, phasesHtml, networkBlock } from './analysis.js';
import { candidates, shows, timings, HL_MODES, HL_SPEEDS } from '../core/highlights.js';
import { icon } from './icons.js';
import { badge } from './badge.js';
import { esc, ratingCls } from './util.js';
import { render, autosave, toast } from './app.js';

const MIN_MS = 1000; // ms of viewing per match minute at 1× (about 1½ minutes a match, plus highlights)
export const SPEEDS = [[1, 'Interactive'], [2, 'Quick'], [4, 'Fast']];
const SHOT = new Set(['goal', 'save', 'miss', 'block']);

// Fitness traffic light: green fit (80+), orange tiring (70-79), red tired (under 70).
const fitCls = f => f >= 80 ? 'ok' : f >= 70 ? 'mid' : 'lo';
const fitBar = f => f >= 80 ? 'fok' : f >= 70 ? 'fmid' : 'r';

function snapshot(c) {
  const m = {};
  for (const p of C.squad(c)) m[p.id] = { fitness: p.fitness, morale: p.morale, injury: p.injury, suspended: p.suspended };
  return m;
}

export function startMatch(S, mode) {
  const c = S.career;
  if (S.busy || !C.userFixture(c)) return;
  const cfg = C.matchConfig(c, mode);
  if (!cfg) return;
  S.busy = true;
  const tbl = C.divTable(c, C.userClub(c).division);
  const before = { snap: snapshot(c), pos: tbl[0].p ? tbl.findIndex(r => r.id === c.userClubId) + 1 : null };
  const cfgJson = JSON.stringify(cfg); // the kick-off state, for the post-match what-if replays
  const st = createMatch({ ...cfg, record: true });
  const names = [cfg.home.club.name, cfg.away.club.name];
  const m = {
    cfg, cfgJson, st, mode, u: cfg.userSide, names, before, seg: 0, segEv: [], revealed: [], feed: [], score: [0, 0],
    paused: false, speed: mode === 'quick' ? 4 : 1, tab: 'live', done: false, applied: false,
    fq: [], fqi: 0, frames: [], prevF: null, ct: 0, segT0: 0, segEnd: 0, possT: [0, 0], acts: [new Map(), new Map()], actsV: 0,
    hq: [], hl: null, hlMinT: -1, hlMode: S.prefs.highlights || 'key', hlFast: S.prefs.hlSpeed === 'fast',
    acc: null, notes: {}, lastNote: null, flash: 0, lastDom: 0, gks: new Set([...cfg.home.players, ...cfg.away.players].filter(p => p.pos === 'GK').map(p => p.id)),
    markSel: null, dirty: true,
    starters: st.sides.map(sd => sd.onPitch.map(x => ({ id: x.p.id, name: x.p.name, pos: x.p.pos, role: x.role }))),
    benchInfo: st.sides.map(sd => sd.bench.map(p => ({ id: p.id, name: p.name, pos: p.pos }))),
    pinfo: new Map([...cfg.home.players, ...cfg.away.players].map(p => [p.id, p])),
    fit0: new Map(), ins: [], dismissed: {}, pausedFor: new Set(), pauseWhy: null, hold: null, pside: cfg.userSide, evf: 'all',
    smart: S.prefs.smartPause || 'key', knockout: cfg.fx.kind !== 'league',
  };
  S.match = m;
  if (mode === 'instant') { conclude(S); return; }
  S.view = 'match';
  render();
}

/** Finish the match (if needed), apply it to the career exactly once, then show the post-match screen. */
async function conclude(S) {
  const m = S.match;
  if (m.applied) return;
  m.applied = true;
  cancelAnimationFrame(m.raf);
  const result = finish(m.st);
  const c = S.career;
  const summary = C.processRound(c, { round: m.cfg.round, season: m.cfg.season, phase: m.cfg.phase, result });
  if (!summary) { S.busy = false; toast('This match was already played'); S.view = 'home'; render(); return; }
  const tbl = C.divTable(c, C.userClub(c).division);
  S.post = { result, cfg: m.cfg, u: m.u, names: m.names, before: m.before, posAfter: tbl.findIndex(r => r.id === c.userClubId) + 1, review: managerReview(result, m.u), cfgJson: m.cfgJson, whatif: null, summary, tab: 'summary', kind: m.cfg.fx.kind };
  S.match = null; S.busy = false; S.view = 'post'; S.sheet = null;
  await autosave();
  render();
}

// ---------- derived match state (from revealed events only) ----------
/** The minute on the clock, from the match time of what is on screen. */
const minuteAt = t => Math.min(t < 2700 ? 45 : 90, Math.floor(t / 60) + 1);
/** During a highlight the clock follows the moment on screen: the build-up's minute, then the shot's. */
function hlMinute(hl) {
  const h = hl.h, st = hlStage(hl);
  if (st.name !== 'BUILD_UP' && st.name !== 'CHANCE_CREATION') return h.min;
  const s = st.name === 'BUILD_UP' ? h.steps[0] : h.steps[hlScene(hl).step] || h.steps[0];
  return Math.min(h.min, minuteAt(s.t));
}
const curMin = m => (m.done ? 90 : !m.seg ? 0 : m.hl ? hlMinute(m.hl) : Math.min(m.ct < 2700 ? 45 : 90, Math.floor(m.ct / 60) + 1));
function liveStats(m) {
  const s = [0, 1].map(() => ({ shots: 0, onT: 0, xg: 0, big: 0, corners: 0, yellows: 0, reds: 0, attacks: 0, passes: 0, passOk: 0, tackles: 0 }));
  for (const e of m.revealed) {
    if (e.side == null) continue;
    const x = s[e.side];
    if (SHOT.has(e.type)) { x.shots++; x.xg += e.xg; if (e.big) x.big++; if (e.type === 'goal' || e.type === 'save') x.onT++; x.attacks++; }
    else if (e.type === 'attack') x.attacks++;
    else if (e.type === 'corner') x.corners++;
    else if (e.type === 'yellow') x.yellows++;
    else if (e.type === 'red') x.reds++;
  }
  for (const sd of [0, 1]) for (const a of m.acts[sd].values()) { s[sd].passes += a.passes || 0; s[sd].passOk += a.passOk || 0; s[sd].tackles += a.tackles || 0; }
  return s;
}
/** Fitness as the viewer sees it: eased from the start to the end of the phase being shown. */
function liveFit(m, id) {
  const known = m.fitKnown?.get(id) ?? m.pinfo.get(id)?.fitness ?? 0;
  if (m.done || !m.fit1) return known;
  const a = m.fit0.get(id), b = m.fit1.get(id);
  if (a == null || b == null) return known;
  return a + (b - a) * Math.max(0, Math.min(1, (m.ct - m.segT0) / 300));
}
/** Players' matches so far (from seen events and on-ball actions), cached per update. */
function lp(m) {
  const now = curMin(m), key = `${m.revealed.length}:${now}:${m.actsV}`;
  if (m._lpKey !== key) { m._lp = livePlayers(m.starters, m.revealed, now, m.benchInfo, m.acts); m._lpKey = key; }
  return m._lp;
}
const avgFit = (m, i) => { const on = lp(m)[i].filter(p => p.onPitch); return on.reduce((t, p) => t + liveFit(m, p.id), 0) / Math.max(1, on.length); };
/** Snapshot fitness either side of an engine step. */
function snapFit(st) { const f = new Map(); for (const sd of st.sides) for (const x of sd.onPitch) f.set(x.p.id, x.fit); return f; }
/** Each side's formation and every player's spot in it, either side of an engine step. */
function snapShape(st) { return st.sides.map(sd => ({ formation: sd.tactics.formation, mentality: sd.tactics.mentality, at: new Map(sd.onPitch.map(x => [x.p.id, { role: x.role, slotI: x.slotI, slot: x.slot }])) })); }
/** Possession: share of live ball time shown so far. */
function possNow(m) { const t = m.possT[0] + m.possT[1]; return t > 0 ? (m.possT[0] / t) * 100 : 50; }
/** The log as far as the viewer has seen: segments already played plus the one in progress. */
const seenLog = m => m.st.log.slice(0, Math.max(0, m.seg));

// ---------- rendering ----------
function compLabel(m) {
  const fx = m.cfg.fx, d = C.userClub(window.__S.career).division;
  if (fx.kind === 'league') return `${C.DIVISIONS[d]} · Matchday ${m.cfg.round + 1}`;
  return fx.kind;
}
export function renderMatch(S) {
  const m = S.match; if (!m) return '';
  const [h, a] = [m.cfg.home.club, m.cfg.away.club];
  const tabs = [['live', 'Live'], ['stats', 'Stats'], ['players', 'Players'], ['events', 'Events']];
  let body = '';
  if (m.tab === 'live') body = `<div class="mlive">
    <section class="mcard mstage"><div class="mrow msth"><b id="msth">Live commentary</b><button id="mskip" class="linkbtn sm" data-act="mSkip" hidden>Skip highlight ›</button></div>
      <div class="mstb" id="mstb"><div class="feed mfeedl" id="mfeedl"></div><div class="mhl" id="mhl"><canvas class="mcanvas" id="mcv" aria-label="Highlight"></canvas><div id="mhlt" class="mhlt" aria-live="polite"></div></div></div></section>
    <section class="mcard"><div class="mmh"><b>Match momentum</b><span id="mmomsum" class="sm muted"></span></div><div id="mmom" class="mmom"></div><div id="mmark" class="mmark"></div></section>
    <section class="mcard"><div class="mrow"><b>Their shape</b><span id="moppf" class="sm muted"></span></div><div id="mopp"></div></section>
    <section class="mcard"><div class="mrow"><b>Match statistics</b></div><div id="mstats"></div></section>
    <section class="mcard"><div class="mrow"><b>Assistant</b><span class="sm muted">advice only: you decide</span></div><div id="masst"></div></section></div>`;
  else if (m.tab === 'stats') body = '<section class="mcard"><div class="mrow"><b>Expected goals</b><span class="sm muted">cumulative xG</span></div><div id="mxgt" class="mxgt"></div></section><section class="mcard"><div class="mrow"><b>Shot map</b><span class="sm muted">sized by xG</span></div><div id="mshots"></div></section><section class="mcard"><div id="mstats"></div></section><section class="mcard"><div class="mrow"><b>Your changes</b><span class="sm muted">what each one did</span></div><div id="mphases"></div></section><section class="mcard"><div class="mrow"><b>Attacking zones</b></div><div id="mroutes"></div></section>';
  else if (m.tab === 'players') body = `<div class="seg mside">${[m.u, 1 - m.u].map(sd => `<button class="${m.pside === sd ? 'on' : ''}" data-act="mPSide" data-v="${sd}">${esc(m.names[sd])}</button>`).join('')}</div><section class="mcard"><div id="mplayers"></div></section>`;
  else body = `<div class="chips mevf">${[['all', 'All'], ['key', 'Goals and cards'], ['chances', 'Chances'], ['changes', 'Changes']].map(([k, l]) => `<button class="chip ${m.evf === k ? 'on' : ''}" data-act="mEvf" data-k="${k}">${l}</button>`).join('')}</div><section class="mcard"><div class="feed" id="mfeed"></div></section>`;
  return `<main class="full match">
  <div class="mhead2" id="mhead">
    <div class="mrow sm"><span class="muted up">${esc(compLabel(m))}</span><span class="mhr"><span id="mclock" class="mclock"></span><button class="iconbtn mhelp" data-act="mHelp" aria-label="Help">${icon('help')}</button></span></div>
    <div class="mteams"><div class="team">${badge(h, 32, { user: m.u === 0 })}<span>${esc(h.name)}<i id="mred0" class="redc"></i></span></div><div id="mscore" class="score2">0 : 0</div><div class="team">${badge(a, 32, { user: m.u === 1 })}<span>${esc(a.name)}<i id="mred1" class="redc"></i></span></div></div>
    <div class="mscorers"><div id="msc0"></div><div id="msc1"></div></div>
    <div id="mpause" class="mpause"></div>
  </div>
  <div class="seg mtabs">${tabs.map(([k, l]) => `<button class="${m.tab === k ? 'on' : ''}" data-act="mTab" data-k="${k}">${l}</button>`).join('')}</div>
  <div id="mbody">${body}</div>
  </main>
  <nav class="mctrl"><div>
    <button data-act="mTactics" ${m.done ? 'disabled' : ''}>${icon('sliders')}<span>Tactics</span></button>
    <button data-act="mSubs" ${m.done ? 'disabled' : ''}>${icon('swap')}<span>Substitutions</span></button>
    <button data-act="mPause" ${m.done ? 'disabled' : ''}>${icon(m.paused ? 'play' : 'pause')}<span>${m.paused ? 'Resume' : 'Pause'}</span></button>
    <button data-act="mSpeedSheet" ${m.done ? 'disabled' : ''}><b class="spd">${m.speed}×</b><span>Speed</span></button>
  </div></nav>`;
}
renderMatch.mount = S => {
  const m = S.match; if (!m) return;
  m.cv = document.getElementById('mcv');
  m.dirty = true; m._stH = null;
  updateDom(m); stageDom(m);
  if (!m.raf) { m.last = performance.now(); m.raf = requestAnimationFrame(t => loop(S, t)); }
};

function statRows(m, full) {
  const s = liveStats(m), u = m.u, o = 1 - u, possU = u === 0 ? possNow(m) : 100 - possNow(m);
  const sl = (l, a, b, fmt = v => v) => { const t = a + b || 1; return `<div class="sline"><div class="mrow"><b class="num">${fmt(a)}</b><span>${l}</span><b class="num">${fmt(b)}</b></div><div class="dual2"><i style="flex:${a / t + 0.0001}"></i><i style="flex:${b / t + 0.0001}"></i></div></div>`; };
  const rows = [sl('Possession', possU, 100 - possU, v => `${Math.round(v)}%`), sl('Expected goals', s[u].xg, s[o].xg, v => v.toFixed(2)), sl('Shots', s[u].shots, s[o].shots), sl('Shots on target', s[u].onT, s[o].onT), sl('Big chances', s[u].big, s[o].big), sl('Team fitness', avgFit(m, u), avgFit(m, o), v => `${Math.round(v)}%`)];
  if (full) rows.push(sl('Passes', s[u].passes, s[o].passes), sl('Pass accuracy', s[u].passes ? (100 * s[u].passOk) / s[u].passes : 0, s[o].passes ? (100 * s[o].passOk) / s[o].passes : 0, v => `${Math.round(v)}%`), sl('Tackles won', s[u].tackles, s[o].tackles), sl('Corners', s[u].corners, s[o].corners), sl('Attacks', s[u].attacks, s[o].attacks), sl('Fouls', m.st.sides[u].fouls, m.st.sides[o].fouls), sl('Yellow cards', s[u].yellows, s[o].yellows), sl('Red cards', s[u].reds, s[o].reds), sl('Substitutions', m.st.sides[u].subsUsed, m.st.sides[o].subsUsed));
  return `<div class="mkey"><span class="me">${esc(m.names[u])}</span><span>${esc(m.names[o])}</span></div>${rows.join('')}`;
}

/** Momentum graph: SVG, user's pressure above the axis, opponent's below, unplayed time left empty. */
export function momentumSvg(m, bars, marks, now) {
  const W = 450, H = 130, mid = 58, amp = 50, bw = W / 45, x = min => (min / 90) * W;
  const rects = bars.map((b, i) => { const v = Math.max(-1, Math.min(1, b.v / 0.45)), hgt = Math.max(1.2, Math.abs(v) * amp); return `<rect x="${(i * bw + 1.6).toFixed(1)}" y="${(v >= 0 ? mid - hgt : mid).toFixed(1)}" width="${(bw - 3.2).toFixed(1)}" height="${hgt.toFixed(1)}" rx="1.6" class="${v >= 0 ? 'mu' : 'mo'}"/>`; }).join('');
  const sym = mk => {
    const cx = x(mk.min - 0.5), y = mid + amp + 12, me = mk.side === m.u, sel = m.markSel === mk.id ? ' sel' : '';
    const shape = mk.type === 'goal' ? `<circle cx="${cx}" cy="${y}" r="4.2" class="${me ? 'fu' : 'fo'}"/>`
      : mk.type === 'red' ? `<rect x="${cx - 2.6}" y="${y - 4}" width="5.2" height="8" rx="1" class="fr"/>`
      : mk.type === 'sub' ? `<path d="M${cx - 4} ${y - 2}h7l-2-2M${cx + 4} ${y + 2}h-7l2 2" class="st ${me ? 'su' : 'so'}"/>`
      : mk.type === 'tactic' ? `<rect x="${cx - 3}" y="${y - 3}" width="6" height="6" transform="rotate(45 ${cx} ${y})" class="${me ? 'fu' : 'fo'} hol"/>` : '';
    return shape ? `<g class="mk${sel}" data-act="mMark" data-id="${mk.id}"><rect x="${cx - 7}" y="${y - 9}" width="14" height="18" fill="transparent"/>${shape}</g>` : '';
  };
  return `<svg viewBox="0 0 ${W} ${H + 18}" role="img" aria-label="Momentum graph">
    <rect x="${x(now)}" y="2" width="${Math.max(0, W - x(now))}" height="${amp * 2 + 8}" class="unplayed" rx="4"/>
    <line x1="0" x2="${W}" y1="${mid}" y2="${mid}" class="axis"/>
    <line x1="${x(45)}" x2="${x(45)}" y1="4" y2="${mid + amp + 4}" class="ht"/>
    ${rects}
    ${now < 90 ? `<line x1="${x(now)}" x2="${x(now)}" y1="2" y2="${mid + amp + 6}" class="now"/>` : ''}
    ${marks.map(sym).join('')}
    <text x="2" y="${H + 16}" class="tl">0'</text><text x="${x(45)}" y="${H + 16}" class="tl" text-anchor="middle">45'</text><text x="${W - 2}" y="${H + 16}" class="tl" text-anchor="end">90'</text>
    ${now > 6 && now < 84 && Math.abs(now - 45) > 6 ? `<text x="${x(now)}" y="${H + 16}" class="tl nowt" text-anchor="middle">${now}'</text>` : ''}
  </svg>`;
}

function scorers(m, side) {
  const g = m.revealed.filter(e => e.type === 'goal' && e.side === side), by = new Map();
  for (const e of g) { const k = e.name.split(' ').slice(-1)[0]; by.set(k, [...(by.get(k) || []), `${e.min}'${e.pen ? ' (p)' : ''}`]); }
  return [...by].map(([n, mins]) => `${esc(n)} ${mins.join(', ')}`).join('<br>');
}

function updateDom(m) {
  const clock = document.getElementById('mclock'); if (!clock) return;
  const now = curMin(m);
  clock.innerHTML = m.done ? 'FULL TIME' : m.paused ? `PAUSED ${now}'` : `<i class="dotlive"></i>${now}' LIVE`;
  clock.classList.toggle('ft', m.done);
  document.getElementById('mscore').textContent = `${m.score[0]} : ${m.score[1]}`;
  document.getElementById('mscore').classList.toggle('pulse', performance.now() - (m.flash || -1e9) < 1600);
  for (const s of [0, 1]) {
    document.getElementById(`msc${s}`).innerHTML = scorers(m, s);
    const reds = m.revealed.filter(e => e.type === 'red' && e.side === s).length;
    document.getElementById(`mred${s}`).innerHTML = reds ? `<b></b>`.repeat(reds) : '';
  }
  const st = document.getElementById('mstats'); if (st) st.innerHTML = statRows(m, m.tab === 'stats');
  if (m.dirty) {
    const idx = indexEvents(m.revealed), log = seenLog(m);
    const mom = document.getElementById('mmom');
    if (mom) {
      const bars = momentumBars(m.revealed, log, now, m.u, 2, idx);
      mom.innerHTML = momentumSvg(m, bars, markers(m.revealed, now), now);
      document.getElementById('mmomsum').textContent = momentumSummary(m.revealed, log, now, m.u, m.names, idx);
      const sel = m.markSel && m.revealed.find(e => e.id === m.markSel);
      document.getElementById('mmark').innerHTML = sel ? `<span class="m">${sel.min}'</span> ${esc(commentary(sel, m.names) || '')}` : '<span class="muted">Tap a marker for details: ● goal · ▮ red card · ⇄ substitution · ◇ tactical change</span>';
    }
    const routes = document.getElementById('mroutes');
    if (routes) routes.innerHTML = zonesHtml(m.revealed, [0, 1].map(sd => laneShares(m.revealed, sd, 0, now)), m.u, m.names);
    const shots = document.getElementById('mshots');
    if (shots) shots.innerHTML = shotMapBlock(m.revealed, m.u, m.names, m.shotSel, m.shotMode || 'dots');
    const ph = document.getElementById('mphases');
    if (ph) ph.innerHTML = phasesHtml(m.revealed, seenLog(m), m.u, m.cfg[m.u === 0 ? 'home' : 'away'].tactics, now, m.names, { live: true });
    const f = document.getElementById('mfeed');
    if (f) f.innerHTML = feedHtml(m);
    const fl = document.getElementById('mfeedl');
    if (fl) fl.innerHTML = feedHtml(m, 14);
    const xt = document.getElementById('mxgt');
    if (xt) xt.innerHTML = xgLegend(m.revealed, m.u, m.names) + xgTimelineSvg(m.revealed, m.u, now);
    const as = document.getElementById('masst');
    if (as) as.innerHTML = assistHtml(m);
    m.dirty = false;
  }
  const op = document.getElementById('mopp');
  if (op) { const h = oppShapeHtml(m); if (h !== m._opH) { op.innerHTML = h; m._opH = h; document.getElementById('moppf').textContent = m._opF; } }
  const pl = document.getElementById('mplayers');
  if (pl) { const h = playersHtml(m); if (h !== m._plH) { pl.innerHTML = h; m._plH = h; } }
  const pb = document.getElementById('mpause');
  if (pb) {
    const h = m.paused && m.pauseWhy && !m.done ? `<div class="mpb"><div class="grow"><b>Smart Pause · ${esc(m.pauseWhy)}</b>${m.ins[0] && !m.pauseWhy.includes(m.ins[0].title) ? `<div class="sm muted">Assistant: ${esc(m.ins[0].title)}</div>` : ''}</div><button class="btn sm" data-act="mPause">${icon('play')} Resume</button></div>` : '';
    if (h !== m._pbH) { pb.innerHTML = h; m._pbH = h; }
  }
}

// ---------- Phase 2 panels ----------
const FILTERS = { key: new Set(['goal', 'yellow', 'red']), chances: SHOT, changes: new Set(['sub', 'tactic', 'injury']) };
/** Escape a commentary line and colour every name by team: yours in red, theirs in dark. */
function namesHtml(m, txt, pairs) {
  const list = pairs.filter(([n]) => n && n.length > 1).sort((a, b) => b[0].length - a[0].length);
  const out = esc(txt);
  if (!list.length) return out;
  const map = new Map(list.map(([n, sd]) => [esc(n), sd]));
  const re = new RegExp([...map.keys()].map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g');
  return out.replace(re, k => `<b class="pn ${map.get(k) === m.u ? 'me' : 'op'}">${k}</b>`);
}
function eventNames(m, e) {
  const sd = e.side, op = sd == null ? null : 1 - sd, pairs = [[m.names[0], 0], [m.names[1], 1]];
  if (sd == null) return pairs;
  for (const k of ['name', 'name2']) if (e[k]) pairs.push([e[k], sd]);
  for (const k of ['gk', 'blocker']) if (e[k]) pairs.push([e[k], op]);
  if (e.shape) for (const p of lp(m)[sd]) pairs.push([surnameOf(p.name), sd]);
  return pairs;
}

function feedHtml(m, limit) {
  const fl = limit ? null : FILTERS[m.evf];
  const rows = m.feed.filter(({ e }) => e.type === 'ht' || !fl || fl.has(e.type)).slice(0, limit || Infinity).map(({ e, txt }) => e.type === 'ht'
    ? `<div class="evsep"><span>Half-time</span><b>${e.score[0]} – ${e.score[1]}</b></div>`
    : `<div class="ev ${e.type === 'goal' ? 'goal' : e.type === 'note' ? 'note' : ''} ${e.side == null ? '' : e.side === m.u ? 'me' : 'op'}"><span class="m">${e.min}'</span><span class="evi ${e.type}${e.side === m.u ? ' me' : ''}"></span><span class="grow">${namesHtml(m, txt, eventNames(m, e))}${SHOT.has(e.type) && !txt.includes('xG') ? ` <span class="xgv">${e.xg.toFixed(2)} xG</span>` : ''}</span></div>`);
  return rows.join('') || `<div class="ev"><span class="m">${curMin(m)}'</span><span class="muted">${m.feed.length ? 'Nothing of this kind yet.' : 'The teams are out. Kick-off is moments away.'}</span></div>`;
}

function assistHtml(m) {
  if (!m.ins.length) return `<p class="sm muted mnone">${m.seg > 1 ? 'Nothing needs your attention right now.' : 'Advice appears as the match unfolds.'}</p>`;
  return m.ins.slice(0, 2).map(i => `<div class="ins ${i.tone}"><div class="mrow"><b>${esc(i.title)}</b><button class="insx" data-act="mDismiss" data-id="${esc(i.id)}" aria-label="Dismiss">${icon('x')}</button></div><p>${esc(i.text)}</p>${i.act && !m.done ? `<button class="btn sm ghost" data-act="mAdvice" data-id="${esc(i.id)}">${i.act.type === 'sub' ? 'Review substitution' : 'Review tactics'}</button>` : ''}</div>`).join('') + (m.ins.some(i => i.id.startsWith('tac:')) ? `<p class="note">Projections use the match engine's own model and assume ${esc(m.names[1 - m.u])} keep their approach.</p>` : '');
}

const ROLE_ORDER = ['GK', 'CB', 'FB', 'WB', 'DM', 'CM', 'WM', 'AM', 'WG', 'ST'];
function playersHtml(m) {
  const side = m.pside, all = lp(m)[side], used = new Set(all.map(p => p.id));
  const on = all.filter(p => p.onPitch).sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role)), off = all.filter(p => !p.onPitch);
  const bench = m.benchInfo[side].filter(b => !used.has(b.id));
  const row = p => {
    const fit = Math.round(liveFit(m, p.id)), pi = m.pinfo.get(p.id), bits = [`<b class="ovrtx">OVR ${pi?.ovr ?? '–'}</b>`, `${p.mins}'`];
    if (p.goals) bits.push(`${p.goals} goal${p.goals > 1 ? 's' : ''}`);
    if (p.assists) bits.push(`${p.assists} assist${p.assists > 1 ? 's' : ''}`);
    if (p.shots && !p.goals) bits.push(`${p.shots} shot${p.shots > 1 ? 's' : ''}`);
    if (p.saves) bits.push(`${p.saves} save${p.saves > 1 ? 's' : ''}`);
    if (p.in > 0) bits.push(`on ${p.in}'`);
    if (!p.onPitch) bits.push(p.red ? `sent off ${p.out}'` : p.injured ? `injured ${p.out}'` : `off ${p.out}'`);
    const cards = `${p.yellow && !p.red ? '<i class="yc"></i>' : ''}${p.red ? '<i class="rc"></i>' : ''}${p.goals ? `<span class="red sm"> ${'●'.repeat(p.goals)}</span>` : ''}`;
    return `<button class="li" data-act="mPlayer" data-id="${p.id}" data-side="${side}"><span class="pos ${p.role === 'GK' ? 'GK' : ''}">${p.role}</span><div class="grow"><div class="t">${esc(p.name)}${cards}</div><div class="s">${bits.join(' · ')}</div></div><div class="mfit" title="Fitness"><span class="sm num">${fit}</span><div class="bar"><i class="${fitBar(fit)}" style="width:${fit}%"></i></div></div><span class="ratingchip ${ratingCls(p.rating)}">${p.rating == null ? '–' : p.rating.toFixed(1)}</span></button>`;
  };
  return `<div class="list">${on.map(row).join('')}</div>${off.length ? `<div class="h3">Off the pitch</div><div class="list">${off.map(row).join('')}</div>` : ''}
  ${bench.length ? `<div class="h3">Bench</div><div class="list">${bench.map(b => { const pi = m.pinfo.get(b.id); return `<div class="li"><span class="pos ${b.pos}">${b.pos}</span><div class="grow"><div class="t">${esc(b.name)}</div><div class="s"><b class="ovrtx">OVR ${pi?.ovr ?? '–'}</b> · Fitness ${Math.round(pi?.fitness ?? 0)} · Form ${Number(pi?.form || 0).toFixed(1)}</div></div><span class="ovr num">${pi?.ovr ?? ''}</span></div>`; }).join('')}</div>` : ''}
  <p class="note">Live ratings update from what has happened so far. The final rating can differ slightly.</p>
  <div class="h3">Chance creation</div>${networkBlock(m.revealed, all, side, m.st.sides[side].tactics.formation, m.names, m.u, m.netSel)}`;
}

/** Cumulative xG for both sides, with goals marked. */
export function xgTimelineSvg(events, u, now) {
  const W = 450, H = 150, L = 28, B = 18, T = 8, shots = events.filter(e => SHOT.has(e.type) && e.min <= now).sort((a, b) => a.min - b.min || a.id - b.id);
  const tot = [0, 0]; for (const e of shots) tot[e.side] += e.xg;
  const ymax = Math.max(1, Math.ceil(Math.max(...tot) * 2) / 2), x = mn => L + (mn / 90) * (W - L - 4), y = v => T + (1 - v / ymax) * (H - T - B);
  const grid = []; for (let v = 0; v <= ymax + 1e-9; v += ymax > 2 ? 1 : 0.5) grid.push(`<line x1="${L}" x2="${W - 4}" y1="${y(v)}" y2="${y(v)}" class="gl"/><text x="${L - 4}" y="${y(v) + 3.5}" class="tl" text-anchor="end">${v.toFixed(1)}</text>`);
  const line = sd => {
    let c = 0, d = `M${x(0)} ${y(0)}`; const dots = [];
    for (const e of shots) if (e.side === sd) { d += `H${x(e.min).toFixed(1)}`; c += e.xg; d += `V${y(c).toFixed(1)}`; if (e.type === 'goal') dots.push(`<circle cx="${x(e.min).toFixed(1)}" cy="${y(c).toFixed(1)}" r="3.6" class="${sd === u ? 'fu' : 'fo'}"/>`); }
    d += `H${x(now).toFixed(1)}`;
    return `<path d="${d}" class="xl ${sd === u ? 'xu' : 'xo'}"/>${dots.join('')}`;
  };
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Expected goals timeline">${grid.join('')}
    <line x1="${x(45)}" x2="${x(45)}" y1="${T}" y2="${H - B}" class="ht"/>${line(1 - u)}${line(u)}
    <text x="${L}" y="${H - 3}" class="tl">0'</text><text x="${x(45)}" y="${H - 3}" class="tl" text-anchor="middle">45'</text><text x="${W - 4}" y="${H - 3}" class="tl" text-anchor="end">90'</text></svg>`;
}
export function xgLegend(events, u, names) {
  const t = [0, 1].map(sd => events.filter(e => e.side === sd && SHOT.has(e.type)).reduce((a, e) => a + e.xg, 0));
  return `<div class="xleg"><span class="me"><i></i>${esc(names[u])} <b class="num">${t[u].toFixed(2)}</b></span><span><i></i>${esc(names[1 - u])} <b class="num">${t[1 - u].toFixed(2)}</b></span></div>`;
}

// ---------- main loop ----------
function loop(S, now) {
  const m = S.match; if (!m || m.applied) return;
  const dt = Math.min(100, now - m.last); m.last = now;
  // Smart Pause waits for a highlight to finish, so the moment is seen before the match stops.
  if (m.injAsk && !m.hl) { const id = m.injAsk; m.injAsk = null; askReplacement(m, id); }
  if (m.hold && !m.hl && now >= m.hold.at) { m.paused = true; m.pauseWhy = m.hold.why; m.hold = null; m.dirty = true; render(); }
  if (!m.paused && !m.done) { if (m.hl) hlTick(m, dt); else if (!m.hold) play(S, m, dt * m.speed); }
  if (!m.applied && !m.aiDone) m.aiDone = !C.precomputeAi(S.career, 3); // the rest of the round, a phase per frame
  if (m.done && !m.hl && now - m.doneAt > 1800) { conclude(S); return; }
  if (m.hl) drawHl(m, now);
  if (now - m.lastDom > 250 || m.dirty) { const t0 = performance.now(); updateDom(m); m.lastDom = now; const pd = m.perfDom || (m.perfDom = { n: 0, sum: 0, max: 0 }), dt = performance.now() - t0; pd.n++; pd.sum += dt; if (dt > pd.max) pd.max = dt; }
  m.raf = requestAnimationFrame(t => loop(S, t));
}

/** The assistant's read of the match, at a phase boundary. Smart Pause can stop for strong advice. */
function think(m) {
  const minute = m.st.minute;
  m.ins = insights({ st: m.st, u: m.u, minute, score: m.score, events: m.revealed, log: seenLog(m), names: m.names, knockout: m.knockout }).filter(i => !(m.dismissed[i.id] > minute));
  m.insAt = m.seg; m.dirty = true;
  if (m.smart === 'all' && minute > 0) {
    const top = m.ins.find(i => pauseWorthy(i) && !m.pausedFor.has(i.id));
    if (top) { m.pausedFor.add(top.id); m.hold = { why: `Assistant: ${top.title}`, at: performance.now() + 250 }; }
  }
}

// ---------- match clock ----------
// The match clock runs through the phase the engine has just simulated: recorded touches update possession and
// passing figures, events are revealed when the clock reaches them, and a chosen moment stops the clock for its
// highlight. Nothing new is simulated while a highlight plays.
function play(S, m, ms) {
  let guard = 0;
  while (ms > 0 && !m.hold && !m.done && !m.hl && guard++ < 60) {
    if (!m.seg || m.ct >= m.segEnd) { if (!nextSeg(S, m)) return; continue; }
    const tgt = Math.min(m.segEnd, m.ct + (ms * 60) / MIN_MS), h = nextHl(m);
    if (h && h.t0 <= tgt) { advanceTo(m, Math.max(m.ct, h.t0)); if (!m.hold) startHl(m, h); return; }
    ms -= ((tgt - m.ct) * MIN_MS) / 60; advanceTo(m, tgt);
  }
}
/** Move the match clock to match time t (seconds): count the touches and reveal the events up to it. */
function advanceTo(m, t) {
  while (m.fqi < m.fq.length && m.fq[m.fqi].t <= t) processFrame(m, m.fq[m.fqi++]);
  if (t > m.ct) m.ct = t;
  revealUpTo(m, t);
}
/** Start the next phase: the engine simulates it now, using the tactics and players as they stand. */
function nextSeg(S, m) {
  if (m.seg > 0) { advanceTo(m, Infinity); ambient(m); }
  if (m.hold) return false;
  if (m.st.done) { m.done = true; m.doneAt = performance.now(); m.ct = 5400; m.dirty = true; updateDom(m); render(); return false; }
  // Between phases everything simulated so far has been shown, so the assistant can read the engine state.
  if (m.insAt !== m.seg) think(m);
  if (m.hold) return false;
  m.fit0 = snapFit(m.st); m.shA = snapShape(m.st);
  m.segEv = step(m.st); m.seg = m.st.seg; m.segT0 = (m.seg - 1) * 300; m.ct = m.segT0;
  const fr = m.st.rec.splice(0);
  m.frames = m.fq.slice(-80).concat(fr); m.fq = fr; m.fqi = 0;
  m.segEnd = Math.max(m.seg * 300, fr.length ? fr[fr.length - 1].t : 0, ...m.segEv.map(e => e.t ?? 0));
  // Every notable moment of the phase gets its highlight built now; the Highlights setting picks which play.
  m.hq = candidates(m.segEv, m.frames, { names: m.names, nameOf: id => m.pinfo.get(id)?.name, gks: m.gks, minT: m.hlMinT, fast: m.hlFast });
  if (m.hq.length) m.hlMinT = m.hq[m.hq.length - 1].t1;
  m.acc = { poss: [0, 0], depth: [0, 0], pass: [0, 0], ok: [0, 0] };
  m.dirty = true;
  m.fit1 = snapFit(m.st); m.shB = snapShape(m.st);
  for (const [id, f] of m.fit0) if (!m.fit1.has(id)) { const sd = m.st.sides.find(x => x.ps.has(id)), ps = sd?.ps.get(id); m.fit1.set(id, ps && ps.endFit !== ps.startFit ? ps.endFit : f); }
  m.fitKnown = new Map([...(m.fitKnown || []), ...m.fit1]);
  return true;
}
/** A recorded touch is reached: count its actions and the time each side had the ball. */
function processFrame(m, f) {
  const p = m.prevF;
  if (p && !f.cut && f.t > p.t) { const dt = f.t - p.t; m.possT[p.poss] += dt; if (m.acc) { m.acc.poss[p.poss] += dt; m.acc.depth[p.poss] += dt * (p.poss === 0 ? p.x : 1 - p.x); } }
  if (f.s.length) {
    for (const [sd, id, k, n] of f.s) { const a = m.acts[sd].get(id) || {}; a[k] = (a[k] || 0) + n; m.acts[sd].set(id, a); if (m.acc && k === 'passes') m.acc.pass[sd] += n; if (m.acc && k === 'passOk') m.acc.ok[sd] += n; }
    m.actsV++;
  }
  m.prevF = f;
}
/** Reveal events up to match time t (seconds). */
function revealUpTo(m, t) {
  while (m.segEv.length) {
    const e = m.segEv[0];
    if ((e.t ?? 0) > t) break;
    m.segEv.shift();
    if (e.type === 'ft' || e.type === 'kickoff') continue;
    m.revealed.push(e); m.dirty = true;
    if (e.type === 'goal') m.score = e.score.slice();
    if (e.quiet) continue;
    const txt = commentary(e, m.names);
    if (txt) m.feed.unshift({ e, txt });
    if (e.type === 'injury' && e.side === m.u && m.st.sides[m.u].pendingInj.some(q => q.id === e.pid)) { m.injAsk = e.pid; m.hold = { why: 'Injury', at: Infinity }; break; }
    const why = pauseReason(e, m.u, m.names, m.smart);
    if (why) { m.hold = { why, at: performance.now() + 900 }; break; }
  }
}

// ---------- commentary between the big moments ----------
const flankWord = l => (l === 'left' ? 'left' : 'right');
/** At most one line per phase on how the game is flowing, from the phase's touches and events; never the same twice running. */
function ambient(m) {
  const A = m.acc, min = Math.min(90, m.seg * 5); if (!A || min === 45 || min >= 90) return;
  const ev = m.revealed.filter(e => e.min > min - 5 && e.min <= min && e.side != null), opts = [];
  const shots10 = m.revealed.filter(e => SHOT.has(e.type) && e.min > min - 10).length, tot = A.poss[0] + A.poss[1];
  for (const s of [0, 1]) {
    const T = m.names[s], o = m.names[1 - s];
    const lanes = { left: 0, right: 0, centre: 0 }; for (const e of ev) if (e.side === s && e.lane && (e.type === 'attack' || SHOT.has(e.type))) lanes[e.lane]++;
    const n = lanes.left + lanes.right + lanes.centre, fl = lanes.left >= lanes.right ? 'left' : 'right';
    if (n >= 3 && lanes[fl] / n >= 0.6) opts.push({ k: `flank${s}${fl}`, s, w: n, txt: `${T} building pressure down the ${flankWord(fl)}.` });
    else if (n >= 4) opts.push({ k: `press${s}`, s, w: n - 1, txt: `${T} keep coming forward.` });
    if (tot > 60 && A.poss[s] / tot >= 0.62) opts.push({ k: `poss${s}`, s, w: 2.5, txt: A.depth[s] / A.poss[s] > 0.58 ? `${T} camped in the ${o} half.` : `${T} controlling possession in midfield.` });
    if (A.pass[s] >= 18 && A.ok[s] / A.pass[s] < 0.68) opts.push({ k: `lose${s}`, s, w: 2, txt: `${T} struggling to keep the ball.` });
  }
  if (!shots10 && min >= 15) opts.push({ k: 'quiet', s: null, w: 1, txt: 'A quiet spell. Neither side is creating much.' });
  const pick = opts.sort((a, b) => b.w - a.w).find(o => o.k !== m.lastNote && !(min - (m.notes[o.k] ?? -99) < 15));
  if (!pick) return;
  m.notes[pick.k] = min; m.lastNote = pick.k;
  m.feed.unshift({ e: { type: 'note', min, side: pick.s, id: `n${min}` }, txt: pick.txt }); m.dirty = true;
}

// ---------- highlights ----------
// IDLE → BUILD_UP → CHANCE_CREATION → SHOT → OUTCOME → RETURN_TO_LIVE. One at a time; the highlight clock runs
// at its own pace (Normal or Fast), pauses with the match and is never sped up by the match speed.
function nextHl(m) {
  for (const h of m.hq) {
    if (h.done) continue;
    if (h.t1 < m.ct - 0.01 || !m.segEv.includes(h.ev)) { h.done = true; continue; } // already past
    if (shows(h.tier, m.hlMode)) return h;
  }
  return null;
}
function startHl(m, h) {
  h.done = true;
  const total = h.stages.reduce((t, s) => t + s.ms, 0);
  m.hl = { h, t: 0, total, shown: false, view: hlView(h) };
  stageDom(m);
}
function hlTick(m, dt) {
  const hl = m.hl; hl.t += dt;
  const st = hlStage(hl);
  // The outcome is revealed (score, statistics, commentary) only when the ball has arrived.
  if (!hl.shown && (st.name === 'OUTCOME' || st.name === 'RETURN_TO_LIVE')) revealHl(m);
  if (hl.t >= hl.total) endHl(m);
}
function revealHl(m) {
  const hl = m.hl; if (hl.shown) return; hl.shown = true;
  advanceTo(m, hl.h.t1);
  if (hl.h.ev.type === 'goal') m.flash = performance.now();
}
function endHl(m) { revealHl(m); const h = m.hl.h; m.hl = null; afterLine(m, h); m.dirty = true; stageDom(m); updateDom(m); }
/** After a highlight, one line of context when there is something worth saying (never a prediction). */
function afterLine(m, h) {
  const e = h.ev, sd = h.side, T = m.names[sd], O = m.names[1 - sd], R = m.revealed, min = e.min, sur = n => (n || '').split(' ').slice(-1)[0];
  const mineEv = R.filter(x => x.side === sd), say = txt => { m.feed.unshift({ e: { type: 'note', min, side: sd, id: `c${e.id}` }, txt }); };
  if (e.type === 'goal') {
    const goals = mineEv.filter(x => x.type === 'goal'), byHim = goals.filter(x => x.pid === e.pid).length, recent = goals.filter(x => min - x.min <= 5).length;
    const a = m.score[sd], b = m.score[1 - sd];
    let behind = false, s0 = 0, s1 = 0; for (const g of R.filter(x => x.type === 'goal')) { if (g.side === sd) s0++; else s1++; if (s1 > s0) behind = true; }
    if (byHim === 3) return say(`Hat-trick for ${e.name}!`);
    if (a === b) return say(`${T} are level${min >= 80 ? ' late on' : ''}.`);
    if (a === b + 1 && behind) return say(`${T} have turned it around.`);
    if (recent >= 2) return say(`${T}: ${recent === 2 ? 'two' : recent} goals in ${Math.max(1, min - goals[goals.length - recent].min) || 1} minutes.`);
    if (byHim === 2) return say(`${sur(e.name)}'s second of the game.`);
    if (a - b >= 3) return say(`${T} are running away with it.`);
    return;
  }
  if (e.type === 'save') {
    const gkSaves = R.filter(x => x.type === 'save' && x.side === sd && x.gk === e.gk).length;
    if (gkSaves >= 3) return say(`${sur(e.gk)} has made ${gkSaves} saves for ${O}.`);
  }
  if (e.how === 'post' || e.how === 'bar') { const ww = mineEv.filter(x => x.how === 'post' || x.how === 'bar').length; if (ww >= 2) return say(`${T} have hit the woodwork ${ww === 2 ? 'twice' : ww + ' times'}.`); }
  if (e.big && e.type !== 'goal') { const big = mineEv.filter(x => x.big && x.type !== 'goal').length; if (big >= 2) return say(`Another big chance missed by ${T}.`); }
  const onT = mineEv.filter(x => x.type === 'goal' || x.type === 'save').length;
  if (e.type === 'save' && onT === 1 && min >= 30) return say(`${T}'s first effort on target.`);
}
function hlStage(hl) {
  let t = hl.t;
  for (let i = 0; i < hl.h.stages.length; i++) { const s = hl.h.stages[i]; if (t < s.ms || i === hl.h.stages.length - 1) return { name: s.name, p: Math.min(1, t / s.ms), ms: s.ms, t }; t -= s.ms; }
}
/** Show the highlight in place of the commentary (same box, so nothing else on screen moves), or bring the commentary back. */
function stageDom(m) {
  const box = document.getElementById('mstb'); if (!box) return;
  const on = !!m.hl, key = on ? m.hl.h.id : null; if (m._stH === key) return; m._stH = key;
  box.classList.toggle('hl', on);
  document.getElementById('mhl').classList.toggle('on', on);
  const h = m.hl?.h, head = document.getElementById('msth');
  head.textContent = on ? `${curMin(m)}' · ${m.names[h.side]}` : 'Live commentary'; m._hm = on ? curMin(m) : null;
  document.getElementById('mskip').hidden = !on;
  if (!on) { const t = document.getElementById('mhlt'); if (t) t.textContent = ''; }
}

// ---------- highlight drawing ----------
const ease = p => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2); // ease in-out cubic
const easeOut = p => 1 - (1 - p) ** 3;
const lerp = (a, b, p) => a + (b - a) * p;
const lerp2 = (a, b, p) => [lerp(a[0], b[0], p), lerp(a[1], b[1], p)];
/** The part of the pitch to show: from just behind where the move started to the goal it attacks. */
function hlView(h) {
  const xs = h.steps.flatMap(s => [s.ball[0], ...Object.values(s.pos).map(p => p[0])]);
  return { x0: Math.max(0, Math.min(0.5, Math.min(...xs) - 0.06)) };
}
/** A point along the shot: free kicks bend round the wall, everything else goes straight. */
function shotAt(h, p) {
  const sh = h.shot; if (h.type !== 'freekick') return lerp2(sh.from, sh.to, p);
  const c = [(sh.from[0] + sh.to[0]) / 2, (sh.from[1] + sh.to[1]) / 2 + (sh.from[1] < 0.5 ? -0.05 : 0.05)], q = 1 - p;
  return [q * q * sh.from[0] + 2 * q * p * c[0] + p * p * sh.to[0], q * q * sh.from[1] + 2 * q * p * c[1] + p * p * sh.to[1]];
}
/** A point along a cross: it bends away from the goal line before dropping in. */
function crossAt(a, b, p) {
  const c = [Math.min(1, Math.max(a[0], b[0]) + 0.03), (a[1] + b[1]) / 2], q = 1 - p;
  return [q * q * a[0] + 2 * q * p * c[0] + p * p * b[0], q * q * a[1] + 2 * q * p * c[1] + p * p * b[1]];
}
/** Where everything is at the current moment of the highlight. */
function hlScene(hl) {
  const h = hl.h, st = hlStage(hl), S = h.steps, n = S.length - 1, last = S[n];
  let pos = last.pos, ball = last.ball, lift = 0, from = null, prog = 1, holder = last.c || last.b || last.a, step = n;
  if (st.name === 'BUILD_UP') {
    pos = S[0].pos; ball = S[0].ball; holder = S[0].c || S[0].a; step = 0;
    if (h.type === 'penalty') { // the run-up: from the edge of the D to the ball
      const sid = h.ev.pid, spot = S[0].ball, p = ease(Math.max(0, (st.p - 0.25) / 0.75));
      pos = { ...pos, [sid]: lerp2([spot[0] - 0.075, spot[1] - 0.05], [spot[0] - 0.012, spot[1] - 0.006], p) }; holder = sid;
    }
  }
  else if (st.name === 'CHANCE_CREATION') {
    const per = st.ms / n, i = Math.min(n - 1, Math.floor(st.t / per)), p = Math.min(1, (st.t - i * per) / per), a = S[i], b = S[i + 1];
    const pe = ease(p), pb = b.kind === 'carry' || b.kind === 'dribble' ? ease(p) : easeOut(p);
    pos = {}; for (const id in b.pos) pos[id] = lerp2(a.pos[id] || b.pos[id], b.pos[id], pe);
    ball = b.kind === 'cross' ? crossAt(a.ball, b.ball, pb) : lerp2(a.ball, b.ball, pb); lift = b.z ? Math.sin(Math.PI * pb) : 0; from = a.ball; prog = pb; step = i + 1;
    holder = p < 0.5 ? b.a || a.c : b.c || b.b;
  } else if (h.shot) {
    const sh = h.shot, sp = st.name === 'SHOT' ? easeOut(st.p) : 1, pp = st.name === 'SHOT' ? ease(st.p) : 1;
    pos = {}; for (const id in last.pos) pos[id] = lerp2(last.pos[id], sh.pos[id] || last.pos[id], pp * 0.6);
    const gk = h.players.find(p => p.gk);
    if (gk && sh.gkTo) pos[gk.id] = lerp2(last.pos[gk.id], [sh.gkTo[0] - 0.008, sh.gkTo[1]], pp);
    else if (gk && h.type === 'penalty') pos[gk.id] = lerp2(last.pos[gk.id], [0.99, 0.5 + (sh.to[1] - 0.5) * 0.55], pp); // dives the right way, but cannot reach it
    if (h.type === 'penalty') { const sid = h.ev.pid, spot = S[0].ball; pos[sid] = lerp2([spot[0] - 0.012, spot[1] - 0.006], [spot[0] + 0.01, spot[1]], Math.min(1, pp * 2)); }
    ball = shotAt(h, sp); from = sh.from; prog = sp;
    lift = sh.how === 'over' || sh.how === 'bar' ? sp * 0.9 : h.type === 'freekick' ? 0.75 * Math.sin(Math.PI * Math.min(1, sp * 1.15)) : sh.header ? 0.25 * Math.sin(Math.PI * sp) : 0;
    // Off the woodwork: the ball comes back out.
    if ((sh.how === 'post' || sh.how === 'bar') && st.name !== 'SHOT') { const q = easeOut(Math.min(1, st.t / 600)); ball = lerp2(sh.to, [sh.to[0] - 0.05, sh.to[1] + (sh.to[1] < 0.5 ? -0.03 : 0.03)], q); lift = sh.how === 'bar' ? 0.9 * (1 - q) : 0; }
    holder = h.ev.pid;
  }
  return { st, pos, ball, lift, from, prog, holder, step };
}
function drawHl(m, now) {
  const cv = m.cv, hl = m.hl; if (!cv || !cv.isConnected || !hl) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1), W = cv.clientWidth, H = cv.clientHeight; if (!W || !H) return;
  // Redraw only when something moves: not while paused, and not once the outcome has settled.
  const st0 = hlStage(hl), still = m.paused || (st0.name === 'OUTCOME' && st0.t > 1000);
  const dk = `${W}x${H}:${still ? (m.paused ? 'p' + hl.t : 'o') : now}:${matchMedia('(prefers-color-scheme: dark)').matches}:${document.documentElement.dataset.theme || ''}`;
  if (still && hl._dk === dk) return;
  hl._dk = dk;
  const t0 = performance.now();
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  const ck = dk.slice(dk.indexOf(':', dk.indexOf(':') + 1) + 1); // theme part of the key
  if (!hl.col || hl.colK !== ck) { const css = getComputedStyle(document.documentElement), col = n => css.getPropertyValue(n).trim(); hl.col = ['--red', '--char', '--ink', '--ink2', '--bg', '--pitch-line'].map(col); hl.colK = ck; }
  const [red, char, ink, ink2, bg, line] = hl.col;
  const h = hl.h, sc = hlScene(hl), st = sc.st;
  const hm = curMin(m); if (hm !== m._hm) { m._hm = hm; m.dirty = true; const hd = document.getElementById('msth'); if (hd) hd.textContent = `${hm}' · ${m.names[h.side]}`; }
  // Fit the shown part of the pitch (metres) into the canvas.
  const x0 = hl.view.x0, Lm = (1.04 - x0) * 105, k = Math.min((W - 16) / Lm, (H - 16) / 68), ox = (W - Lm * k) / 2, oy = (H - 68 * k) / 2;
  const X = x => ox + (x - x0) * 105 * k, Y = y => oy + y * 68 * k;
  const fade = st.name === 'RETURN_TO_LIVE' ? 1 - st.p : st.name === 'BUILD_UP' ? Math.min(1, st.t / 260) : 1;
  g.globalAlpha = fade;
  // Pitch markings.
  g.strokeStyle = line; g.lineWidth = 1.3;
  g.beginPath(); g.moveTo(X(Math.max(0, x0)), Y(0)); g.lineTo(X(1), Y(0)); g.lineTo(X(1), Y(1)); g.lineTo(X(Math.max(0, x0)), Y(1)); if (x0 <= 0.001) g.closePath(); g.stroke();
  if (x0 < 0.5) { g.beginPath(); g.moveTo(X(0.5), Y(0)); g.lineTo(X(0.5), Y(1)); g.stroke(); g.beginPath(); g.arc(X(0.5), Y(0.5), 9.15 * k, 0, Math.PI * 2); g.stroke(); }
  const box = (dx, dy) => g.strokeRect(X(1 - dx / 105), Y(0.5 - dy / 68), (dx / 105) * 105 * k, (dy / 68) * 2 * 68 * k);
  box(16.5, 20.15); box(5.5, 9.15);
  g.beginPath(); g.arc(X(1 - 11 / 105), Y(0.5), 9.15 * k, Math.PI * 0.705, Math.PI * 1.295); g.stroke();
  g.fillStyle = line; g.beginPath(); g.arc(X(1 - 11 / 105), Y(0.5), 1.6, 0, Math.PI * 2); g.fill();
  g.strokeStyle = ink2; g.lineWidth = 2.2; g.strokeRect(X(1), Y(0.5 - 3.66 / 68), 2 * k, (7.32 / 68) * 68 * k);
  const mine = h.side === m.u, tc = mine ? red : char;
  // Where the attack is developing: a shaded zone, and the direction of the move.
  const zA = Math.min(1, st.name === 'BUILD_UP' ? st.t / 500 : 1) * (mine ? 0.09 : 0.07);
  g.globalAlpha = fade * zA; g.fillStyle = tc;
  const z = h.zone; g.fillRect(X(Math.max(x0, z.x0)), Y(z.y0), X(z.x1) - X(Math.max(x0, z.x0)), Y(z.y1) - Y(z.y0));
  g.globalAlpha = fade;
  if (st.name === 'BUILD_UP' || (st.name === 'CHANCE_CREATION' && h.type === 'counter')) {
    const a = h.steps[0].ball, b = h.steps[1]?.ball || h.shot?.from || [Math.min(1, a[0] + 0.2), a[1]];
    const p = st.name === 'BUILD_UP' ? easeOut(Math.min(1, st.t / 700)) : 1;
    arrow(g, X(a[0]), Y(a[1]), X(lerp(a[0], b[0], p)), Y(lerp(a[1], b[1], p)), tc, fade * 0.35, Math.max(3, k * 1.1));
  }
  // Passing trajectories so far (dashed), and the shot path.
  g.setLineDash([4, 4]); g.lineWidth = 1.5;
  for (let i = 1; i < h.steps.length && i <= sc.step; i++) {
    const a = h.steps[i - 1].ball, b = h.steps[i].ball, cur = i === sc.step && st.name === 'CHANCE_CREATION';
    if (h.steps[i].kind === 'carry' || h.steps[i].kind === 'dribble') continue;
    const cross = h.steps[i].kind === 'cross', pe = cur ? sc.prog : 1;
    g.strokeStyle = tc; g.globalAlpha = fade * (cur ? 0.75 : 0.4); g.beginPath(); g.moveTo(X(a[0]), Y(a[1]));
    if (cross) for (let q = 1; q <= 12; q++) { const c = crossAt(a, b, pe * q / 12); g.lineTo(X(c[0]), Y(c[1])); } else { const e = lerp2(a, b, pe); g.lineTo(X(e[0]), Y(e[1])); }
    g.stroke();
    if (!cur) { const t0 = cross ? crossAt(a, b, 0.9) : lerp2(a, b, 0.9); g.setLineDash([]); arrowHead(g, X(t0[0]), Y(t0[1]), X(b[0]), Y(b[1]), tc, fade * 0.5, 5); g.setLineDash([4, 4]); }
  }
  // Where the ball was won (a tackle, an interception, a mistake or a rebound): a pulse at the spot.
  if (h.lead && (st.name === 'BUILD_UP' || (st.name === 'CHANCE_CREATION' && sc.step <= 1))) {
    const b0 = h.steps[0].ball, pr = st.name === 'BUILD_UP' ? Math.min(1, st.t / 700) : 1;
    g.globalAlpha = fade * 0.5 * (1 - pr * 0.6); g.strokeStyle = h.lead.kind === 'mistake' ? ink : tc; g.lineWidth = 2;
    g.beginPath(); g.arc(X(b0[0]), Y(b0[1]), 6 + pr * 10, 0, Math.PI * 2); g.stroke(); g.globalAlpha = fade;
  }
  if (h.shot && (st.name === 'SHOT' || st.name === 'OUTCOME' || st.name === 'RETURN_TO_LIVE')) {
    const e = st.name === 'SHOT' ? sc.ball : h.shot.to;
    g.strokeStyle = h.shot.type === 'goal' ? red : ink; g.globalAlpha = fade * 0.7; g.beginPath(); g.moveTo(X(h.shot.from[0]), Y(h.shot.from[1]));
    if (h.type === 'freekick') { const pe = st.name === 'SHOT' ? sc.prog : 1; for (let q = 1; q <= 14; q++) { const c = shotAt(h, pe * q / 14); g.lineTo(X(c[0]), Y(c[1])); } } else g.lineTo(X(e[0]), Y(e[1]));
    g.stroke();
  }
  g.setLineDash([]); g.globalAlpha = fade;
  // Players: only those involved.
  const r = Math.max(6, Math.min(10, k * 1.25)), drawn = [];
  for (const p of h.players) {
    const q = sc.pos[p.id]; if (!q) continue;
    const x = X(q[0]), y = Y(q[1]);
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fillStyle = p.side === m.u ? red : char; g.globalAlpha = fade * (p.gk ? 0.65 : 1); g.fill(); g.globalAlpha = fade;
    if (p.id === sc.holder && p.side === h.side) { g.lineWidth = 2; g.strokeStyle = ink; g.beginPath(); g.arc(x, y, r + 3, 0, Math.PI * 2); g.stroke(); }
    drawn.push({ p, x, y });
  }
  // The ball, with a shadow when it is in the air.
  const bx = X(sc.ball[0]), by = Y(sc.ball[1]), up = sc.lift * Math.min(18, H / 12), br = Math.max(3.5, r * 0.55) * (1 + sc.lift * 0.25);
  if (up > 0.5) { g.globalAlpha = fade * 0.25; g.fillStyle = ink; g.beginPath(); g.ellipse(bx, by, br, br * 0.55, 0, 0, Math.PI * 2); g.fill(); g.globalAlpha = fade; }
  g.beginPath(); g.arc(bx, by - up, br, 0, Math.PI * 2); g.fillStyle = bg; g.fill(); g.strokeStyle = ink; g.lineWidth = 1.6; g.stroke();
  // Names only for the players directly involved right now.
  const named = new Set([sc.holder]);
  if (st.name === 'CHANCE_CREATION') { const s = h.steps[sc.step]; if (s?.b) named.add(s.b); if (s?.a) named.add(s.a); }
  if (h.shot && st.name !== 'BUILD_UP' && st.name !== 'CHANCE_CREATION') { named.add(h.ev.pid); if (h.shot.type === 'save') named.add(h.players.find(p => p.gk)?.id); if (h.shot.type === 'block') named.add(h.ev.pid2); }
  g.font = `600 ${Math.max(10, Math.min(12.5, W / 34))}px -apple-system, Inter, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  const boxes = [];
  for (const d of drawn) {
    if (!named.has(d.p.id)) continue;
    const nm = d.p.name.split(' ').slice(-1)[0]; if (!nm) continue;
    const tw = g.measureText(nm).width + 10, th = 17;
    let tx = Math.max(tw / 2 + 2, Math.min(W - tw / 2 - 2, d.x)), ty = d.y - r - 12;
    const hit = b => Math.abs(b.x - tx) < (b.w + tw) / 2 && Math.abs(b.y - ty) < th;
    if (ty < th / 2 || boxes.some(hit)) ty = d.y + r + 12;
    if (boxes.some(hit)) ty += th;
    boxes.push({ x: tx, y: ty, w: tw });
    g.fillStyle = bg; g.globalAlpha = fade * 0.9; roundRect(g, tx - tw / 2, ty - th / 2, tw, th, 6); g.fill(); g.globalAlpha = fade;
    g.fillStyle = d.p.side === m.u ? red : ink; g.fillText(nm, tx, ty + 0.5);
  }
  // The outcome, once the ball has arrived.
  if (st.name === 'OUTCOME' || st.name === 'RETURN_TO_LIVE') {
    const word = h.lines.word, goal = h.shot?.type === 'goal', a = st.name === 'OUTCOME' ? Math.min(1, st.t / 220) : 1;
    if (goal) { const pr = Math.min(1, st.t / 900); g.globalAlpha = fade * 0.35 * (1 - pr); g.strokeStyle = red; g.lineWidth = 3; g.beginPath(); g.arc(X(1), Y(0.5), 8 + pr * 46, 0, Math.PI * 2); g.stroke(); }
    g.globalAlpha = fade * a; g.font = `800 ${Math.max(15, Math.min(22, W / 18))}px -apple-system, Inter, sans-serif`;
    const tw = g.measureText(word).width + 22, tx = Math.min(W - tw / 2 - 8, X(1 - 0.18)), ty = Y(0.5) < H / 2 ? Y(0.16) : Y(0.84);
    g.fillStyle = goal && h.side === m.u ? red : ink; roundRect(g, tx - tw / 2, ty - 17, tw, 34, 10); g.fill();
    g.fillStyle = goal && h.side === m.u ? '#FFFFFF' : bg; g.fillText(word, tx, ty + 1);
  }
  g.globalAlpha = 1;
  // Caption: the commentary for this stage.
  const cap = st.name === 'BUILD_UP' ? h.lines.build : st.name === 'CHANCE_CREATION' ? h.lines.create[Math.max(0, sc.step - 1)] || h.lines.build : st.name === 'SHOT' ? h.lines.shot : h.lines.out;
  if (cap !== m._cap) {
    m._cap = cap; const t = document.getElementById('mhlt');
    if (t) t.innerHTML = cap ? `<span>${namesHtml(m, cap, [...eventNames(m, h.ev), ...h.players.flatMap(p => [[p.name, p.side], [surnameOf(p.name), p.side]])])}</span>` : ''; // one flex child keeps the spaces
  }
  const pf = m.perf || (m.perf = { n: 0, sum: 0, max: 0 }), dt = performance.now() - t0; pf.n++; pf.sum += dt; if (dt > pf.max) pf.max = dt;
}
function arrowHead(g, x1, y1, x2, y2, c, a, s) {
  const ang = Math.atan2(y2 - y1, x2 - x1); if (!isFinite(ang)) return;
  g.save(); g.globalAlpha = a; g.fillStyle = c; g.beginPath(); g.moveTo(x2, y2);
  g.lineTo(x2 - Math.cos(ang - 0.45) * s * 1.6, y2 - Math.sin(ang - 0.45) * s * 1.6); g.lineTo(x2 - Math.cos(ang + 0.45) * s * 1.6, y2 - Math.sin(ang + 0.45) * s * 1.6); g.closePath(); g.fill(); g.restore();
}
function arrow(g, x1, y1, x2, y2, c, a, w) {
  const ang = Math.atan2(y2 - y1, x2 - x1), len = Math.hypot(x2 - x1, y2 - y1); if (len < 6) return;
  g.save(); g.globalAlpha = a; g.strokeStyle = c; g.fillStyle = c; g.lineWidth = w; g.lineCap = 'round';
  g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2 - Math.cos(ang) * w * 2, y2 - Math.sin(ang) * w * 2); g.stroke();
  g.beginPath(); g.moveTo(x2, y2); g.lineTo(x2 - Math.cos(ang - 0.45) * w * 3.6, y2 - Math.sin(ang - 0.45) * w * 3.6); g.lineTo(x2 - Math.cos(ang + 0.45) * w * 3.6, y2 - Math.sin(ang + 0.45) * w * 3.6); g.closePath(); g.fill();
  g.restore();
}
function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }

// ---------- controls ----------
export const matchAction = {
  mSkip: () => { const m = window.__S.match; if (m?.hl) endHl(m); },
  mHlMode: d => { const S = window.__S, m = S.match; S.prefs.highlights = d.v; setPref('highlights', d.v); if (m) { m.hlMode = d.v; if (m.hl && !shows(m.hl.h.tier, d.v)) endHl(m); } },
  mHlSpeed: d => { const S = window.__S, m = S.match; S.prefs.hlSpeed = d.v; setPref('hlSpeed', d.v); if (m) { m.hlFast = d.v === 'fast'; for (const h of m.hq) if (!h.done) h.stages = timings(h, m.hlFast); } },
  mPause: () => { const m = window.__S.match; if (!m || m.done) return; if (m.hold) { m.hold = null; m.paused = true; } else m.paused = !m.paused; m.pauseWhy = null; m.sheetPaused = false; },
  mSmart: d => { const S = window.__S, m = S.match; S.prefs.smartPause = d.v; setPref('smartPause', d.v); if (m) m.smart = d.v; },
  mPSide: d => { const m = window.__S.match; if (m) { m.pside = +d.v; m._plH = null; } },
  mEvf: d => { const m = window.__S.match; if (m) { m.evf = d.k; m.dirty = true; } },
  mDismiss: d => { const m = window.__S.match; if (!m) return; m.dismissed[d.id] = m.st.minute + 15; m.ins = m.ins.filter(i => i.id !== d.id); m.dirty = true; },
  mAdvice: d => {
    const S = window.__S, m = S.match, i = m?.ins.find(x => x.id === d.id); if (!i || m.done) return;
    holdForSheet(m);
    if (i.act.type === 'sub') { m.subOut = i.act.out; m.suggestIn = i.act.in; S.sheet = { type: 'subs' }; }
    else { m.pendingT = { ...m.st.sides[m.u].tactics, ...i.act.tactics }; m.suggestT = true; initShape(m); S.sheet = { type: 'mtactics' }; }
  },
  mPlayer: d => { const S = window.__S; if (S.match) S.sheet = { type: 'mplayer', id: d.id, side: +d.side }; },
  mSpeedSheet: () => { const S = window.__S; if (!S.match || S.match.done) return; S.sheet = { type: 'mspeed' }; },
  mSpeed: d => { const S = window.__S, m = S.match; if (!m) return; S.sheet = null; if (d.v === 'instant') { m.paused = false; conclude(S); return; } m.speed = +d.v; },
  mTab: d => { const m = window.__S.match; if (m) { m.tab = d.k; m.dirty = true; } },
  mMark: d => { const m = window.__S.match; if (m) { m.markSel = m.markSel === +d.id ? null : +d.id; m.dirty = true; } },
  mHelp: () => { const S = window.__S, m = S.match; if (!m) return; if (!m.done) holdForSheet(m); S.sheet = { type: 'help', t: 'match' }; },
  mSubs: d => { const S = window.__S, m = S.match; if (!m || m.done) return; holdForSheet(m); m.subOut = d?.out || null; m.suggestIn = null; S.sheet = { type: 'subs' }; },
  mTactics: () => { const S = window.__S, m = S.match; if (!m || m.done) return; holdForSheet(m); m.pendingT = { ...m.st.sides[m.u].tactics }; m.suggestT = false; initShape(m); S.sheet = { type: 'mtactics' }; },
  mSubOut: d => { const m = window.__S.match; m.subOut = m.subOut === d.id ? null : d.id; m.suggestIn = null; },
  mSubIn: d => {
    const S = window.__S, m = S.match; if (!m.subOut || m.done) return;
    if (m.subOut.startsWith('inj:')) {
      const injId = m.subOut.slice(4), injName = m.st.sides[m.u].pendingInj.find(q => q.id === injId)?.name || '';
      if (userFill(m.st, m.u, injId, d.id)) { revealAction(m, m.st.events[m.st.events.length - 1]); toast(`${m.pinfo.get(d.id)?.name || 'Substitute'} on for ${injName}`); }
      else toast('That change cannot be made right now');
      m.subOut = null; m.suggestIn = null; m._lpKey = null; m.dirty = true; return;
    }
    const outName = lp(m)[m.u].find(p => p.id === m.subOut)?.name || '';
    const ok = userSub(m.st, m.u, m.subOut, d.id);
    if (ok) {
      const ev = m.st.events[m.st.events.length - 1]; revealAction(m, ev);
      m.ins = m.ins.filter(i => i.act?.type !== 'sub' || (i.act.out !== m.subOut && i.act.in !== d.id));
      toast(`${m.pinfo.get(d.id)?.name || 'Substitute'} on for ${outName}`);
    } else toast('That change cannot be made right now');
    m.subOut = null; m.suggestIn = null; m._lpKey = null; m.dirty = true;
  },
  mSubDone: () => { const S = window.__S, m = S.match; if (!m) return; m.subOut = null; S.sheet = null; releaseSheet(m); },
  mSetT: d => { const m = window.__S.match; m.pendingT[d.k] = d.v; },
  mShSel: d => {
    const m = window.__S.match; if (!m?.shape) return;
    const a = m.shape.find(x => x.id === m.shSel), b = m.shape.find(x => x.id === d.id); if (!b) return;
    if (m.shSwap && a && b !== a && !b.gk) {
      for (const k of ['role', 'x', 'y', 'slotI', 'run']) [a[k], b[k]] = [b[k], a[k]]; // the run belongs to the position
      toast(`${surnameOf(a.name)} to ${a.role}, ${surnameOf(b.name)} to ${b.role}`);
      m.shSel = null; m.shSwap = false; return;
    }
    m.shSwap = false; m.shSel = m.shSel === d.id || b.gk ? null : d.id;
  },
  mShSwap: () => { const m = window.__S.match; if (m?.shSel) m.shSwap = !m.shSwap; },
  mShRun: d => { const m = window.__S.match, a = m?.shape?.find(x => x.id === m.shSel); if (a) a.run = d.v || null; },
  mShReset: () => { const m = window.__S.match; if (m) { initShape(m); } },
  mApplyT: () => {
    const S = window.__S, m = S.match, cur = m.st.sides[m.u].tactics;
    const newShape = m.pendingT.formation !== cur.formation;
    if (JSON.stringify(cur) !== JSON.stringify(m.pendingT)) { userTactics(m.st, m.u, m.pendingT); revealAction(m, m.st.events[m.st.events.length - 1]); m.ins = m.ins.filter(i => i.act?.type !== 'tactics'); }
    if (!newShape && m.shape) applyShape(m);
    m.shape = null; m.shSel = null; m.shSwap = false;
    S.sheet = null; releaseSheet(m);
  },
  resume: S => { if (S.match) releaseSheet(S.match); },
  speedSheet: S => {
    const m = S.match;
    return `<h3>Match speed</h3><div class="list">${SPEEDS.map(([v, l]) => `<button class="opt" data-act="mSpeed" data-v="${v}"><b class="spd">${v}×</b><div class="grow"><div>${l}</div><div class="sm muted" style="font-weight:400">About ${speedWords(90 * MIN_MS / v / 1000)} a match, plus highlights</div></div>${m.speed === v ? `<span class="red">${icon('check')}</span>` : ''}</button>`).join('')}
    <button class="opt" data-act="mSpeed" data-v="instant">${icon('bolt')}<div class="grow"><div>Instant result</div><div class="sm muted" style="font-weight:400">Play the rest now with your current team and tactics</div></div></button></div>
    <p class="note">Speed changes only how fast the match clock runs; highlights keep their own pace. The match plays out the same way at every speed and with any highlight setting.</p>
    ${hlSettings(S.prefs)}
    <div class="sm muted" style="margin:18px 0 6px">Smart Pause</div><div class="seg">${[['off', 'Off'], ['key', 'Key moments'], ['all', 'Plus advice']].map(([k, l]) => `<button class="${m.smart === k ? 'on' : ''}" data-act="mSmart" data-v="${k}">${l}</button>`).join('')}</div>
    <p class="note">Key moments: goals, red cards, injuries to your players and half-time. Plus advice also pauses when your assistant has strong advice.</p>`;
  },
  subSheet: S => subPitchSheet(S.match),
  tacticsSheet: S => {
    const m = S.match, t = m.pendingT;
    const seg = (k, opts) => `<div class="sm muted" style="margin:14px 0 6px">${{ mentality: 'Mentality', style: 'Playing style', press: 'Pressing', width: 'Width' }[k]}</div><div class="seg">${opts.map(o => `<button class="${t[k] === o ? 'on' : ''}" data-act="mSetT" data-k="${k}" data-v="${o}">${o}</button>`).join('')}</div>`;
    return `<h3>Tactics</h3><div class="chips">${[...FORMATION_NAMES, ...(FORMATIONS[CUSTOM] ? [CUSTOM] : [])].map(f => `<button class="chip ${t.formation === f ? 'on' : ''}" data-act="mSetT" data-k="formation" data-v="${f}">${formationLabel(f)}</button>`).join('')}</div>
    ${shapeEditor(m)}
    ${seg('mentality', OPTIONS.mentality)}<div class="sm muted" style="margin:14px 0 6px">Playing style</div><div class="chips wrap">${OPTIONS.style.map(o => `<button class="chip ${t.style === o ? 'on' : ''}" data-act="mSetT" data-k="style" data-v="${o}">${o}</button>`).join('')}</div>${seg('press', OPTIONS.press)}${seg('width', OPTIONS.width)}
    ${m.suggestT ? '<p class="note red">Your assistant\'s suggestion is selected. Nothing changes until you tap Apply.</p>' : ''}<button class="btn" style="margin-top:18px" data-act="mApplyT">Apply</button><p class="note">Changes affect the match from the next five-minute phase; nothing already played is altered.</p>`;
  },
};
/** Sheets opened during play pause the match, and closing them resumes it only if it was running before. */
function holdForSheet(m) { m.sheetPaused = !m.paused && !m.hold; if (m.hold) { m.hold = null; } m.paused = true; }
function releaseSheet(m) { if (m.sheetPaused) { m.paused = false; m.pauseWhy = null; } m.sheetPaused = false; m.suggestIn = null; m.suggestT = false; }

const speedWords = sec => (sec >= 90 ? `${Math.round(sec / 30) / 2} minutes`.replace('.5', '½') : `${Math.round(sec / 5) * 5} seconds`);
const surnameOf = n => n.split(' ').slice(-1)[0];
const fitLabel = (p, role) => p.pos === role ? 'Natural' : familiarity(p.pos, role) >= 0.85 ? 'Can play' : 'Out of position';

/** Your players on the pitch, placed in the current formation's slots (from what has been shown so far). */
function pitchSlots(m) {
  const side = m.st.sides[m.u], slots = FORMATIONS[side.tactics.formation];
  const engRole = new Map(side.onPitch.map(x => [x.p.id, x.role]));
  const on = lp(m)[m.u].filter(p => p.onPitch).map(p => ({ ...p, role: engRole.get(p.id) || p.role }));
  const used = new Set(), out = slots.map(([role, x, y]) => ({ role, x, y, p: null }));
  for (const pl of side.onPitch) if (pl.slotI != null && out[pl.slotI] && pl.slot) out[pl.slotI] = { role: pl.role, x: pl.slot[0], y: pl.slot[1], p: null };
  for (const q of side.pendingInj || []) if (q.slotI != null && out[q.slotI] && injShown(m, q.id)) out[q.slotI] = { role: q.role, x: q.slot?.[0] ?? out[q.slotI].x, y: q.slot?.[1] ?? out[q.slotI].y, p: null, inj: q };
  for (const sl of out) { if (sl.inj) continue; const p = on.find(q => !used.has(q.id) && q.role === sl.role); if (p) { sl.p = p; used.add(p.id); } }
  for (const sl of out) if (!sl.p && !sl.inj) { const p = on.find(q => !used.has(q.id)); if (p) { sl.p = p; used.add(p.id); } }
  return out;
}

/** An injury to one of your players has been shown (so his open spot can be offered). */
function injShown(m, id) { return m.revealed.some(e => e.type === 'injury' && e.pid === id); }
/** Your player is injured: stop and open the substitutions on his spot. */
function askReplacement(m, id) {
  const S = window.__S; if (!S || m.done) return;
  if (S.sheet) { m.hold = { why: 'Injury: choose a replacement in Substitutions', at: performance.now() + 900 }; return; }
  m.hold = null; holdForSheet(m); m.subOut = 'inj:' + id; m.suggestIn = null; S.sheet = { type: 'subs' };
  setTimeout(render, 0);
}

/**
 * The opposition as you see them from the touchline: their formation as far as the match has been shown, every player in
 * his spot, and an open spot wherever a player has been sent off or carried off and not replaced. In the engine nobody
 * covers an open spot, so the space there is real: with their left-back gone, your chances down your right roughly double.
 * Drawn the way you attack (their goal at the top); their left is on your right.
 */
function oppShapes(m) {
  const o = 1 - m.u, A = (m.shA || snapShape(m.st))[o], B = (m.shB || snapShape(m.st))[o];
  const live = new Map(lp(m)[o].map(p => [p.id, p])), f = FORMATIONS[B.formation] || FORMATIONS['4-3-3'];
  const spots = f.map(([role, x, y]) => ({ role, x, y, p: null, gone: null }));
  const place = (id, q) => { const sp = spots[q.slotI]; if (!sp || sp.p) return false; sp.p = live.get(id); sp.role = q.role; if (q.slot) { sp.x = q.slot[0]; sp.y = q.slot[1]; } return true; };
  const shown = id => live.get(id)?.onPitch;
  for (const [id, q] of B.at) if (shown(id)) place(id, q); // where they are after this phase
  const same = A.formation === B.formation;
  for (const [id, q] of A.at) if (shown(id) && !B.at.has(id)) { // still on as far as you have seen (his exit comes later in the phase)
    if (!(same && place(id, q))) { const k = spots.findIndex(sp => !sp.p && sp.role === q.role) >= 0 ? spots.findIndex(sp => !sp.p && sp.role === q.role) : spots.findIndex(sp => !sp.p); if (k >= 0) place(id, { ...q, slotI: k, slot: null }); }
  }
  for (const [id, q] of B.at) if (!shown(id) && live.get(id) == null) { // came on, but you have not seen it yet: his man is still there in your view
    const sp = spots[q.slotI]; if (sp && !sp.p) { const was = [...A.at].find(([pid, a]) => a.slotI === q.slotI && shown(pid)); if (was) sp.p = live.get(was[0]); }
  }
  for (const sp of spots) if (!sp.p) { // an open spot: who left it
    const who = [...A.at, ...B.at].find(([pid, a]) => (same || B.at.has(pid)) && a.slotI === spots.indexOf(sp) && live.get(pid) && !live.get(pid).onPitch);
    const lost = [...live.values()].filter(p => !p.onPitch && (p.red || p.injured));
    sp.gone = who ? live.get(who[0]) : lost[0] || null;
  }
  return { spots, formation: B.formation, mentality: B.mentality, men: [...live.values()].filter(p => p.onPitch).length };
}
const SIDE_ROLES = new Set(['FB', 'WB', 'WM', 'WG']);
function oppShapeHtml(m) {
  const { spots, formation, mentality, men } = oppShapes(m), o = 1 - m.u;
  m._opF = `${formationLabel(formation)} · ${mentality}${men < 11 ? ` · ${men} men` : ''}`;
  const ys = spots.filter(sp => sp.role !== 'GK').map(sp => sp.y), lo = Math.min(...ys), hi = Math.max(...ys);
  const W = 300, H = 290, X = sp => 30 + (1 - sp.x) * (W - 60), Y = sp => (sp.role === 'GK' ? 28 : 84 + (sp.y - lo) / Math.max(0.05, hi - lo) * (H - 146)); // lines spread over the box, as on the Substitutions pitch
  const dots = spots.map(sp => {
    const x = X(sp), y = Y(sp);
    if (!sp.p) return `<g class="sp empty inj"><circle cx="${x}" cy="${y}" r="15"/><text x="${x}" y="${y + 5}" class="so">!</text><text x="${x}" y="${y + 29}" class="nm">${sp.role} gap</text></g>`;
    const fit = Math.round(liveFit(m, sp.p.id)), arc = 2 * Math.PI * 17;
    return `<g class="sp op ${sp.role === 'GK' ? 'gk' : ''}"><circle cx="${x}" cy="${y}" r="17" class="ring"/><circle cx="${x}" cy="${y}" r="17" class="fit ${fitCls(fit)}" stroke-dasharray="${(arc * fit / 100).toFixed(1)} ${arc.toFixed(1)}" transform="rotate(-90 ${x} ${y})"/>
      <circle cx="${x}" cy="${y}" r="13.5" class="dot"/><text x="${x}" y="${y + 4}" class="ovr" style="font-size:10.5px">${sp.role}</text>
      ${sp.p.yellow ? `<rect x="${x + 12}" y="${y - 21}" width="7" height="10" rx="1.5" class="yc"/>` : ''}<text x="${x}" y="${y + 30}" class="nm">${esc(surnameOf(sp.p.name))}</text></g>`;
  }).join('');
  const svg = `<svg class="subpitch opppitch" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(m.names[o])}: ${esc(m._opF)}">
    <rect x="6" y="6" width="${W - 12}" height="${H - 12}" rx="8" class="pf"/><path d="M${W / 2 - 50} 6v40h100v-40M${W / 2 - 22} 6v14h44v-14" class="pl"/><path d="M6 ${H - 6}h${W - 12}" class="pl"/>
    <text x="${W / 2}" y="${H - 12}" class="dir">You attack this way ↑</text>${dots}</svg>`;
  const side = sp => { const x = 1 - sp.x; return x < 0.4 ? 'left' : x > 0.6 ? 'right' : null; };
  const notes = [];
  for (const sp of spots.filter(sp => !sp.p && sp.role !== 'GK')) {
    const why = sp.gone ? `${surnameOf(sp.gone.name)} ${sp.gone.red ? 'was sent off' : 'went off injured'}` : 'a player short';
    const lr = side(sp), where = SIDE_ROLES.has(sp.role) && lr ? `attack down your ${lr}` : sp.role === 'CB' ? 'balls in behind and through the middle should find room' : sp.role === 'ST' || sp.role === 'AM' || sp.role === 'WG' ? 'they have less to break with, so your full-backs can push on' : 'there is room between their lines';
    notes.push(`<li><b>No ${(POS_LABEL[sp.role] || sp.role).toLowerCase()}</b> (${why}): ${where}.</li>`);
  }
  const tired = spots.filter(sp => sp.p && sp.role !== 'GK' && liveFit(m, sp.p.id) < 70).sort((a, b) => liveFit(m, a.p.id) - liveFit(m, b.p.id)).slice(0, 2);
  for (const sp of tired) { const lr = side(sp); notes.push(`<li><b>${esc(surnameOf(sp.p.name))}</b> (${sp.role}) is tiring at ${Math.round(liveFit(m, sp.p.id))} fitness${lr && (sp.role === 'FB' || sp.role === 'WB') ? `: run at him down your ${lr}` : ''}.</li>`); }
  const booked = spots.filter(sp => sp.p && sp.p.yellow && ['CB', 'FB', 'WB', 'DM'].includes(sp.role)).slice(0, 2);
  for (const sp of booked) notes.push(`<li><b>${esc(surnameOf(sp.p.name))}</b> (${sp.role}) is on a yellow: he cannot tackle freely.</li>`);
  return svg + (notes.length ? `<ul class="oppnotes">${notes.join('')}</ul>` : `<p class="sm muted oppnotes">Full strength${m.seg ? '; no obvious weak spot yet' : ''}. Gaps, tired legs and booked defenders show here.</p>`);
}

function subPitchSheet(m) {
  const side = m.st.sides[m.u], left = 5 - side.subsUsed, slots = pitchSlots(m);
  // The keeper has his own spot by the goal; the outfield shape is spread over the rest of the box.
  const out = slots.filter(sl => sl.role !== 'GK').map(sl => sl.y), lo = Math.min(...out), hi = Math.max(...out);
  const W = 300, H = 390, px = x => 28 + x * (W - 56), py = y => H - 118 - ((y - lo) / Math.max(0.05, hi - lo)) * (H - 118 - 46);
  const tags = [];
  const marks = slots.map(sl => {
    const X = sl.role === 'GK' ? W / 2 : px(sl.x), Y = sl.role === 'GK' ? H - 56 : py(sl.y);
    if (!sl.p && sl.inj) return `<g class="sp empty inj ${m.subOut === 'inj:' + sl.inj.id ? 'sel' : ''}" data-act="mSubOut" data-id="inj:${sl.inj.id}" role="button" aria-label="Open spot: ${sl.role}, ${esc(sl.inj.name)} injured"><circle cx="${X}" cy="${Y}" r="25" class="hit"/><circle cx="${X}" cy="${Y}" r="17"/><text x="${X}" y="${Y + 5}" class="so">+</text><text x="${X}" y="${Y + 31}" class="nm">${sl.role}</text></g>`;
    if (!sl.p) return `<g class="sp empty"><circle cx="${X}" cy="${Y}" r="17"/><text x="${X}" y="${Y + 4}" class="so">–</text><text x="${X}" y="${Y + 31}" class="nm">${sl.role}</text></g>`;
    const p = sl.p, pi = m.pinfo.get(p.id), fit = Math.round(liveFit(m, p.id)), sel = m.subOut === p.id;
    const arc = 2 * Math.PI * 20, rc = ratingCls(p.rating);
    // Rating tags go in their own layer above every player, so a neighbour's ring never hides one.
    tags.push(`<g class="rt ${rc}" style="pointer-events:none"><rect x="${X + 9}" y="${Y - 27}" width="26" height="15" rx="5"/><text x="${X + 22}" y="${Y - 16}">${p.rating == null ? '–' : p.rating.toFixed(1)}</text></g>`);
    return `<g class="sp ${sel ? 'sel' : ''} ${sl.role === 'GK' ? 'gk' : ''}" data-act="mSubOut" data-id="${p.id}" role="button" aria-label="${esc(p.name)}, ${sl.role}, overall ${pi?.ovr}, rating ${p.rating == null ? 'none' : p.rating.toFixed(1)}, fitness ${fit}">
      <circle cx="${X}" cy="${Y}" r="25" class="hit"/>
      <circle cx="${X}" cy="${Y}" r="20" class="ring"/><circle cx="${X}" cy="${Y}" r="20" class="fit ${fitCls(fit)}" stroke-dasharray="${(arc * fit / 100).toFixed(1)} ${arc.toFixed(1)}" transform="rotate(-90 ${X} ${Y})"/>
      <circle cx="${X}" cy="${Y}" r="16.5" class="dot"/><text x="${X}" y="${Y + 5}" class="ovr">${pi?.ovr ?? ''}</text>
      ${p.yellow ? `<rect x="${X - 27}" y="${Y - 26}" width="8" height="11" rx="1.5" class="yc"/>` : ''}
      <text x="${X}" y="${Y + 34}" class="nm">${esc(surnameOf(p.name))}</text></g>`;
  }).join('');
  const pitch = `<svg class="subpitch" viewBox="0 0 ${W} ${H}" role="img" aria-label="Your team on the pitch">
    <rect x="6" y="6" width="${W - 12}" height="${H - 12}" rx="8" class="pf"/><line x1="6" y1="20" x2="${W - 6}" y2="20" class="pl"/>
    <path d="M${W / 2 - 50} ${H - 6}v-40h100v40M${W / 2 - 22} ${H - 6}v-14h44v14" class="pl"/><path d="M${W / 2 - 34} 20a34 34 0 0 0 68 0" class="pl"/>
    ${marks}${tags.join("")}</svg>`;
  const legend = '<div class="sublegend"><span><b class="k ovr">64</b> overall</span><span>match rating <i class="rk r8"></i>8+ <i class="rk r7"></i>7s <i class="rk r5"></i>5s <i class="rk r4"></i>under 5</span><span>fitness ring <i class="fk ok"></i>80+ <i class="fk mid"></i>70–79 <i class="fk lo"></i>under 70</span></div>';
  let lower;
  const sel = m.subOut && slots.find(sl => sl.p?.id === m.subOut);
  const open = m.subOut?.startsWith('inj:') && slots.find(sl => sl.inj && 'inj:' + sl.inj.id === m.subOut);
  if (!left) lower = '<p class="note">You have used all five substitutions.</p>';
  else if (open) {
    const role = open.role, q = open.inj, best = bestBench(side, role)?.id;
    const bench = side.bench.filter(p => !side.usedBench.has(p.id)).map(p => ({ p, v: Math.round(roleRating(p, role) * familiarity(p.pos, role)), fit: Math.round(liveFit(m, p.id)) })).sort((a, b) => b.v - a.v);
    lower = `<div class="subhead"><div><b>Replace ${esc(q.name)} (injured)</b><div class="sm muted">${role} · you are down to ten until someone comes on</div></div></div>
    <div class="list subsl">${bench.map(({ p, v, fit }) => `<button class="li ${p.id === best ? 'sugg' : ''}" data-act="mSubIn" data-id="${p.id}"><span class="pos ${p.pos}">${p.pos}</span><div class="grow"><div class="t">${esc(p.name)}${p.id === best ? ' <span class="tag sg">Suggested</span>' : ''}</div><div class="s">${fitLabel(p, role)} · OVR ${p.ovr} · Fit ${fit} · Form ${Number(p.form || 0).toFixed(1)}</div></div><div class="rolev"><b class="num">${v}</b><span>as ${role}</span></div></button>`).join('') || '<div class="empty">No substitutes left on the bench</div>'}</div>
    <p class="note">If you close this without choosing, your assistant brings on the suggested player when the next phase starts.</p>`;
  }
  else if (!sel) lower = `<p class="note center" style="margin-top:4px">Tap a player to replace them.</p>`;
  else {
    const role = sel.role, outP = sel.p, outPi = m.pinfo.get(outP.id);
    const bench = side.bench.filter(p => !side.usedBench.has(p.id)).map(p => ({ p, v: Math.round(roleRating(p, role) * familiarity(p.pos, role)), fit: Math.round(liveFit(m, p.id)) })).sort((a, b) => b.v - a.v);
    const outV = outPi ? Math.round(roleRating(outPi, role) * familiarity(outPi.pos, role)) : null;
    lower = `<div class="subhead"><div><b>Replace ${esc(outP.name)}</b><div class="sm muted">${role} · rating in role ${outV ?? '–'} · fitness ${Math.round(liveFit(m, outP.id))} · match ${outP.rating == null ? '–' : outP.rating.toFixed(1)}</div></div><button class="linkbtn sm" data-act="mSubOut" data-id="${outP.id}">Cancel</button></div>
    <div class="list subsl">${bench.map(({ p, v, fit }) => `<button class="li ${m.suggestIn === p.id ? 'sugg' : ''}" data-act="mSubIn" data-id="${p.id}"><span class="pos ${p.pos}">${p.pos}</span><div class="grow"><div class="t">${esc(p.name)}${m.suggestIn === p.id ? ' <span class="tag sg">Suggested</span>' : ''}</div><div class="s">${fitLabel(p, role)} · OVR ${p.ovr} · Fit ${fit} · Form ${Number(p.form || 0).toFixed(1)}</div></div><div class="rolev"><b class="num ${outV != null && v > outV ? '' : 'muted'}">${v}</b><span>as ${role}</span></div></button>`).join('') || '<div class="empty">No substitutes left on the bench</div>'}</div>
    <p class="note">The big number is each substitute's rating as ${role}, after any penalty for playing out of position; compare it with ${esc(surnameOf(outP.name))}'s ${outV ?? '–'}. Form is their recent average match rating.</p>`;
  }
  return `<div class="hrow"><h3 style="margin:0">Substitutions</h3><span class="sm muted">${left} of 5 left</span></div>${pitch}${legend}${lower}
  <button class="btn ghost" style="margin-top:14px" data-act="mSubDone">Done</button>`;
}

// ---------- in-match player roles: positions, swaps and runs (this match only) ----------
const SPX = x => 22 + x * 256, SPY = y => 386 - y * 380; // same pitch space as the pre-match tactics screen
const RUN_DIR = { overlap: [0.1, 0.16], invert: [0.14, 0.1], stay: [0, -0.07], beyond: [0, 0.17], hold: [0, -0.06], inside: [0.13, 0.08], outside: [0.09, 0.12], behind: [0, 0.15], drop: [0, -0.12] };

/** A working copy of your players' spots and runs, edited in the tactics sheet and applied with Apply. */
function initShape(m) {
  const side = m.st.sides[m.u], eng = new Map(side.onPitch.map(pl => [pl.p.id, pl]));
  m.shape = pitchSlots(m).map((sl, i) => sl.p && { id: sl.p.id, name: sl.p.name, role: sl.role, x: sl.x, y: sl.y, slotI: i, run: eng.get(sl.p.id)?.run || null, gk: sl.role === 'GK' }).filter(Boolean);
  m.shSel = null; m.shSwap = false;
}

function applyShape(m) {
  const side = m.st.sides[m.u], eng = new Map(side.onPitch.map(pl => [pl.p.id, pl]));
  const plan = [], said = [];
  for (const a of m.shape) {
    const pl = eng.get(a.id); if (!pl || a.gk) continue;
    const run = a.run && runOf(a.role, a.run) ? a.run : null;
    const moved = pl.role !== a.role, spot = !pl.slot || Math.abs(pl.slot[0] - a.x) > 1e-6 || Math.abs(pl.slot[1] - a.y) > 1e-6, ran = run !== (pl.run || null);
    if (!moved && !spot && !ran) continue;
    plan.push({ id: a.id, role: a.role, slot: [a.x, a.y], slotI: a.slotI, run });
    const n = surnameOf(a.name);
    if (moved) said.push(`${n} moves to ${POS_LABEL[a.role] || a.role}${run ? ` (${RUNS[run].label.toLowerCase()})` : ''}`);
    else if (ran) said.push(run ? `${n} told to ${RUNS[run].label.toLowerCase()}` : `${n} back to his normal role`);
    else said.push(`${n} takes up a new position`);
  }
  if (!plan.length) return;
  const text = said.length > 2 ? `${said.slice(0, 2).join(', ')} and ${said.length - 2} more change${said.length > 3 ? 's' : ''}` : said.join(', ');
  if (userShape(m.st, m.u, plan, text)) { revealAction(m, m.st.events[m.st.events.length - 1]); toast('Player changes apply from the next phase'); }
}

function shapeArrow(a) {
  if (!runOf(a.role, a.run)) return '';
  let [dx, dy] = RUN_DIR[a.run];
  const sd = a.x < 0.5 ? -1 : 1;
  if (a.run === 'inside' || a.run === 'invert') dx *= -sd; else if (a.run === 'overlap' || a.run === 'outside') dx *= sd;
  const x1 = SPX(a.x), y1 = SPY(a.y) - (dy > 0 ? 17 : -17), x2 = SPX(Math.max(0.03, Math.min(0.97, a.x + dx))), y2 = SPY(a.y + dy) - (dy > 0 ? 17 : -17);
  return `<path class="runa" d="M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}" marker-end="url(#mRunHead)"/>`;
}

function shapeEditor(m) {
  const cur = m.st.sides[m.u].tactics;
  if (m.pendingT.formation !== cur.formation) return '<div class="sm muted" style="margin:14px 0 6px">Players</div><p class="note">Apply the new formation first, then open Tactics again to move players and set their runs.</p>';
  if (!m.shape) initShape(m);
  const sel = m.shape.find(a => a.id === m.shSel);
  const marks = m.shape.map(a => {
    const X = SPX(a.x), Y = SPY(a.y), on = a.id === m.shSel, cand = m.shSwap && !on && !a.gk;
    return `<g class="sp tp ${a.gk ? 'gk' : ''} ${on ? 'sel' : ''} ${cand ? 'cand' : ''}" data-act="mShSel" data-id="${a.id}" role="button" aria-label="${esc(a.name)}, ${a.role}${a.run ? ', ' + RUNS[a.run].label : ''}">
      <circle cx="${X}" cy="${Y}" r="22" class="hit"/><circle cx="${X}" cy="${Y}" r="14" class="dot"/>
      <text x="${X}" y="${Y + 4.5}" class="ovr" style="font-size:11px">${a.role}</text>
      <text x="${X}" y="${Y + 28}" class="nm">${esc(surnameOf(a.name))}</text></g>`;
  }).join('');
  const pitch = `<svg class="subpitch tacpitch" viewBox="0 0 300 410" role="img" aria-label="Your players' positions and runs">
    <defs><marker id="mRunHead" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="var(--red)"/></marker></defs>
    <rect x="6" y="6" width="288" height="398" rx="10" class="pf"/><path d="M6 205h288" class="pl"/><circle cx="150" cy="205" r="34" class="pl"/>
    <rect x="80" y="6" width="140" height="56" class="pl"/><rect x="80" y="348" width="140" height="56" class="pl"/>
    ${m.shape.map(shapeArrow).join('')}${marks}</svg>`;
  let panel;
  if (!sel) panel = '<p class="note center" style="margin-top:4px"><b>Tap</b> a player to set his run or swap him with a team-mate. <b>Drag</b> a player to move him within his area: his role changes with where he stands.</p>';
  else {
    const opts = RUN_FOR[sel.role] || [], run = runOf(sel.role, sel.run) ? sel.run : null;
    panel = `<div class="subhead"><div><b>${esc(sel.name)}</b><div class="sm muted">${POS_LABEL[sel.role] || sel.role}${run ? ' · ' + RUNS[run].label : ''}</div></div><button class="linkbtn sm" data-act="mShSel" data-id="${sel.id}">Done</button></div>
    ${opts.length ? `<div class="seg runseg" style="margin-top:8px">${[null, ...opts].map(k => `<button class="${run === k ? 'on' : ''}" data-act="mShRun" data-v="${k || ''}">${k ? RUNS[k].label : 'Default'}</button>`).join('')}</div><p class="note">${run ? RUNS[run].desc : 'No special run: he plays the role as normal.'}</p>` : '<p class="note">No runs for this role.</p>'}
    <button class="btn ghost" style="margin-top:8px" data-act="mShSwap">${m.shSwap ? 'Tap a team-mate to swap with… (cancel)' : 'Swap position with a team-mate'}</button>`;
  }
  const changed = (() => { const eng = new Map(m.st.sides[m.u].onPitch.map(pl => [pl.p.id, pl])); return m.shape.some(a => { const pl = eng.get(a.id); return pl && !a.gk && (pl.role !== a.role || (pl.run || null) !== (runOf(a.role, a.run) ? a.run : null) || !pl.slot || pl.slot[0] !== a.x || pl.slot[1] !== a.y); }); })();
  return `<div class="hrow" style="margin:16px 0 0"><div class="sm muted">Players</div>${changed ? '<button class="linkbtn sm" data-act="mShReset">Undo player changes</button>' : ''}</div>${pitch}${panel}`;
}

// Drag a player within his area (defence, midfield or attack), like the pre-match custom shape editor.
let shDrag = null, shDragEnd = 0;
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', e => {
    const g = e.target.closest?.('.tacpitch g.tp'); if (!g || g.classList.contains('gk')) return;
    const m = window.__S?.match, a = m?.shape?.find(x => x.id === g.dataset.id); if (!a) return;
    shDrag = { g, svg: g.ownerSVGElement, a, zone: ZONE_OF[a.role], x0: e.clientX, y0: e.clientY, moved: false, to: [a.role, a.x, a.y] };
    g.setPointerCapture?.(e.pointerId);
  });
  document.addEventListener('pointermove', e => {
    if (!shDrag) return;
    if (!shDrag.moved && Math.hypot(e.clientX - shDrag.x0, e.clientY - shDrag.y0) < 6) return;
    shDrag.moved = true; e.preventDefault();
    const pt = shDrag.svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
    const q = pt.matrixTransform(shDrag.svg.getScreenCTM().inverse());
    const to = placeIn(shDrag.zone, (q.x - 22) / 256, (386 - q.y) / 380);
    const clash = window.__S.match.shape.some(b => b !== shDrag.a && Math.hypot((b.x - to[1]) * 0.75, b.y - to[2]) < 0.085);
    if (!clash) shDrag.to = to;
    const [r, x, y] = shDrag.to;
    shDrag.g.setAttribute('transform', `translate(${(SPX(x) - SPX(shDrag.a.x)).toFixed(1)} ${(SPY(y) - SPY(shDrag.a.y)).toFixed(1)})`);
    shDrag.g.classList.add('dragging'); const t = shDrag.g.querySelector('text.ovr'); if (t) t.textContent = r;
  }, { passive: false });
  document.addEventListener('pointerup', () => {
    if (!shDrag) return;
    const d = shDrag; shDrag = null; if (!d.moved) return;
    shDragEnd = Date.now();
    const [r, x, y] = d.to, before = d.a.role;
    d.a.role = r; d.a.x = x; d.a.y = y;
    if (d.a.run && !runOf(r, d.a.run)) d.a.run = null;
    if (before !== r) toast(`${surnameOf(d.a.name)} would play as ${POS_LABEL[r] || r}`);
    render();
  });
  // The click that ends a drag is not a tap.
  document.addEventListener('click', e => { if (Date.now() - shDragEnd < 400 && e.target.closest?.('.tacpitch')) { e.stopPropagation(); e.preventDefault(); } }, true);
}

/** Player panel: one player's match so far. */
export function playerSheet(S) {
  const m = S.match, d = S.sheet; if (!m) return '';
  const p = lp(m)[d.side].find(x => x.id === d.id), pi = m.pinfo.get(d.id); if (!p) return '<h3>Player</h3><p>Not involved yet.</p>';
  const fit = Math.round(liveFit(m, p.id)), gk = p.role === 'GK';
  const cell = (l, v) => `<div><span class="sm muted">${l}</span><b class="num">${v}</b></div>`;
  const cells = [cell('Minutes', p.mins), cell('Goals', p.goals), cell('Assists', p.assists), cell('Shots', `${p.shots}${p.shots ? ` (${p.onT} on target)` : ''}`), cell('xG', p.xg.toFixed(2)), cell('Key passes', p.keyPasses), cell('Passes', `${p.passOk}/${p.passes}`), cell('Dribbles', `${p.dribOk}/${p.drib}`), cell('Tackles won', p.tackles), cell('Interceptions', p.ints), cell('Blocks', p.blocks), cell('Aerials won', p.aer), gk ? cell('Saves', p.saves) : '', cell('Conceded while on', p.conceded), cell('Cards', p.red ? 'Red' : p.yellow ? 'Yellow' : 'None')].join('');
  const canSub = d.side === m.u && p.onPitch && !m.done && m.st.sides[m.u].subsUsed < 5;
  return `<div class="pp-head"><div class="grow"><h3 style="margin:0">${esc(p.name)}</h3><div class="sm muted">${esc(m.names[d.side])} · ${p.role}${pi && pi.pos !== p.role ? ` (natural ${pi.pos})` : ''}${pi ? ` · OVR ${pi.ovr} · age ${pi.age}` : ''}</div></div><span class="ratingchip ${ratingCls(p.rating)}" style="font-size:20px">${p.rating == null ? '–' : p.rating.toFixed(1)}</span></div>
  <div class="mfit wide"><span class="sm">Fitness <b class="num">${fit}</b></span><div class="bar"><i class="${fitBar(fit)}" style="width:${fit}%"></i></div></div>
  <div class="ppgrid">${cells}</div>
  ${pi ? `<div class="sm muted" style="margin-top:10px">Morale ${Math.round(pi.morale)} · form ${(pi.form ?? 6.6).toFixed(1)}</div>` : ''}
  ${canSub ? `<button class="btn" style="margin-top:16px" data-act="mSubs" data-out="${p.id}">${icon('swap')} Substitute ${esc(p.name.split(' ').slice(-1)[0])}</button>` : ''}
  <p class="note">The live rating counts only what has happened so far. The final rating can differ slightly.</p>`;
}

/** A manager action is an engine event too; show it straight away (it carries the minute the engine recorded). */
function revealAction(m, ev) {
  if (!ev || m.revealed.includes(ev)) return;
  m.segEv = m.segEv.filter(e => e !== ev);
  m.revealed.push(ev); m.feed.unshift({ e: ev, txt: commentary(ev, m.names) }); m.dirty = true;
}

/** Highlight settings (used in the match speed sheet and the game settings). */
export function hlSettings(prefs, act = ['mHlMode', 'mHlSpeed']) {
  const mode = prefs.highlights || 'key', sp = prefs.hlSpeed || 'normal';
  return `<div class="sm muted" style="margin:18px 0 6px">Highlights</div><div class="seg">${HL_MODES.map(([k, l]) => `<button class="${mode === k ? 'on' : ''}" data-act="${act[0]}" data-v="${k}">${l}</button>`).join('')}</div>
  <p class="note">${{ extended: 'Every promising attack and every real chance.', key: 'Goals, big chances, penalties, woodwork, important saves and dangerous counters.', goals: 'Only goals, so a highlight starting means a goal.', off: 'Commentary only: no highlights, just commentary, momentum and statistics.' }[mode]}</p>
  <div class="sm muted" style="margin:14px 0 6px">Highlight speed</div><div class="seg">${HL_SPEEDS.map(([k, l]) => `<button class="${sp === k ? 'on' : ''}" data-act="${act[1]}" data-v="${k}">${l}</button>`).join('')}</div>`;
}
