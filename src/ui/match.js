// Live match screen. Drives the engine segment by segment and shows only what the engine produced:
// the scoreline, momentum, pitch animations, statistics and commentary all read the same revealed events.
// Animations use their own seeded random stream and never feed back into the simulation.
import * as C from '../core/career.js';
import { createMatch, step, finish, userSub, userTactics, commentary, SEGMENTS } from '../core/engine.js';
import { FORMATIONS, FORMATION_NAMES, roleRating, familiarity, CUSTOM, formationLabel } from '../core/player.js';
import { OPTIONS } from '../core/tactics.js';
import { managerReview } from '../core/review.js';
import { indexEvents, momentumBars, momentumSummary, markers, laneShares, momentumAt } from '../core/momentum.js';
import { RNG } from '../core/rng.js';
import { livePlayers, insights, pauseReason, pauseWorthy } from '../core/assistant.js';
import { setPref } from '../core/save.js';
import { shotMapBlock, zonesHtml, phasesHtml, networkBlock } from './analysis.js';
import { icon } from './icons.js';
import { badge } from './badge.js';
import { esc, ratingCls } from './util.js';
import { render, autosave, toast } from './app.js';

const BASE_MS = 2500; // one five-minute segment at 1×
export const SPEEDS = [[1, 'Interactive'], [2, 'Quick'], [4, 'Fast']];
const SHOT = new Set(['goal', 'save', 'miss', 'block']);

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
  const st = createMatch(cfg);
  const names = [cfg.home.club.name, cfg.away.club.name];
  const m = {
    cfg, st, mode, u: cfg.userSide, names, before, seg: 0, t: 0, segEv: [], revealed: [], feed: [], score: [0, 0],
    paused: false, speed: mode === 'quick' ? 4 : 1, tab: 'live', done: false, applied: false,
    pos: [{}, {}], ball: { x: 0.5, y: 0.5 }, tweens: [], labels: [], hl: null, possSide: 0, flash: 0, lastDom: 0,
    rnd: new RNG(`${cfg.seed}|anim`), desc: 'The teams are out. Kick-off is moments away.', descAt: 0, markSel: null, dirty: true,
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
  S.post = { result, cfg: m.cfg, u: m.u, names: m.names, before: m.before, posAfter: tbl.findIndex(r => r.id === c.userClubId) + 1, review: managerReview(result, m.u), summary, tab: 'summary', kind: m.cfg.fx.kind };
  S.match = null; S.busy = false; S.view = 'post'; S.sheet = null;
  await autosave();
  render();
}

// ---------- derived match state (from revealed events only) ----------
const curMin = m => (m.done ? 90 : Math.min(90, Math.floor(m.seg ? (m.seg - 1) * 5 + Math.min(1, m.t / segMs(m)) * 5 : 0)));
const segMs = m => BASE_MS / m.speed;
function liveStats(m) {
  const s = [0, 1].map(() => ({ shots: 0, onT: 0, xg: 0, big: 0, corners: 0, yellows: 0, reds: 0, attacks: 0 }));
  for (const e of m.revealed) {
    if (e.side == null) continue;
    const x = s[e.side];
    if (SHOT.has(e.type)) { x.shots++; x.xg += e.xg; if (e.big) x.big++; if (e.type === 'goal' || e.type === 'save') x.onT++; x.attacks++; }
    else if (e.type === 'attack') x.attacks++;
    else if (e.type === 'corner') x.corners++;
    else if (e.type === 'yellow') x.yellows++;
    else if (e.type === 'red') x.reds++;
  }
  return s;
}
/** Fitness as the viewer sees it: eased from the start to the end of the phase being shown. */
function liveFit(m, id) {
  const known = m.fitKnown?.get(id) ?? m.pinfo.get(id)?.fitness ?? 0;
  if (m.done || !m.fit1) return known;
  const a = m.fit0.get(id), b = m.fit1.get(id);
  if (a == null || b == null) return known;
  return a + (b - a) * Math.min(1, m.t / segMs(m));
}
/** Players' matches so far (from seen events), cached per update. */
function lp(m) {
  const now = curMin(m), key = `${m.revealed.length}:${now}`;
  if (m._lpKey !== key) { m._lp = livePlayers(m.starters, m.revealed, now, m.benchInfo); m._lpKey = key; }
  return m._lp;
}
const avgFit = (m, i) => { const on = lp(m)[i].filter(p => p.onPitch); return on.reduce((t, p) => t + liveFit(m, p.id), 0) / Math.max(1, on.length); };
/** Snapshot fitness either side of an engine step. */
function snapFit(st) { const f = new Map(); for (const sd of st.sides) for (const x of sd.onPitch) f.set(x.p.id, x.fit); return f; }
function possNow(m) {
  const log = m.st.log; if (!log.length) return 50;
  const done = m.seg - 1, cur = log[m.seg - 1];
  let sum = 0; for (let i = 0; i < done; i++) sum += log[i].poss;
  const w = Math.min(1, m.t / segMs(m));
  return ((sum + (cur ? cur.poss * w : 0)) / Math.max(0.001, done + (cur ? w : 0))) * 100 || 50;
}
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
    <section class="mcard"><div class="mmh"><b>Match momentum</b><span id="mmomsum" class="sm muted"></span></div><div id="mmom" class="mmom"></div><div id="mmark" class="mmark"></div></section>
    <section class="mcard"><canvas class="mcanvas" id="mcv" aria-label="Live pitch"></canvas><div id="mdesc" class="mdesc"></div><div id="mlast" class="mlast"></div></section>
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
  m.dirty = true;
  updateDom(m);
  if (!m.raf) { m.last = performance.now(); m.raf = requestAnimationFrame(t => loop(S, t)); }
};

function statRows(m, full) {
  const s = liveStats(m), u = m.u, o = 1 - u, possU = u === 0 ? possNow(m) : 100 - possNow(m);
  const sl = (l, a, b, fmt = v => v) => { const t = a + b || 1; return `<div class="sline"><div class="mrow"><b class="num">${fmt(a)}</b><span>${l}</span><b class="num">${fmt(b)}</b></div><div class="dual2"><i style="flex:${a / t + 0.0001}"></i><i style="flex:${b / t + 0.0001}"></i></div></div>`; };
  const rows = [sl('Possession', possU, 100 - possU, v => `${Math.round(v)}%`), sl('Expected goals', s[u].xg, s[o].xg, v => v.toFixed(2)), sl('Shots', s[u].shots, s[o].shots), sl('Shots on target', s[u].onT, s[o].onT), sl('Big chances', s[u].big, s[o].big), sl('Team fitness', avgFit(m, u), avgFit(m, o), v => `${Math.round(v)}%`)];
  if (full) rows.push(sl('Corners', s[u].corners, s[o].corners), sl('Attacks', s[u].attacks, s[o].attacks), sl('Fouls', m.st.sides[u].fouls, m.st.sides[o].fouls), sl('Yellow cards', s[u].yellows, s[o].yellows), sl('Red cards', s[u].reds, s[o].reds), sl('Substitutions', m.st.sides[u].subsUsed, m.st.sides[o].subsUsed));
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
    const xt = document.getElementById('mxgt');
    if (xt) xt.innerHTML = xgLegend(m.revealed, m.u, m.names) + xgTimelineSvg(m.revealed, m.u, now);
    const as = document.getElementById('masst');
    if (as) as.innerHTML = assistHtml(m);
    const last = document.getElementById('mlast');
    if (last) last.innerHTML = m.feed[0] ? `<span class="m">${m.feed[0].e.min}'</span> ${esc(m.feed[0].txt)}` : '';
    m.dirty = false;
  }
  const d = document.getElementById('mdesc'); if (d) d.textContent = m.desc;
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
function feedHtml(m) {
  const fl = FILTERS[m.evf];
  const rows = m.feed.filter(({ e }) => e.type === 'ht' || !fl || fl.has(e.type)).map(({ e, txt }) => e.type === 'ht'
    ? `<div class="evsep"><span>Half-time</span><b>${e.score[0]} – ${e.score[1]}</b></div>`
    : `<div class="ev ${e.type === 'goal' ? 'goal' : ''}"><span class="m">${e.min}'</span><span class="evi ${e.type}${e.side === m.u ? ' me' : ''}"></span><span class="grow">${esc(txt)}${SHOT.has(e.type) && !txt.includes('xG') ? ` <span class="xgv">${e.xg.toFixed(2)} xG</span>` : ''}</span></div>`);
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
    return `<button class="li" data-act="mPlayer" data-id="${p.id}" data-side="${side}"><span class="pos ${p.role === 'GK' ? 'GK' : ''}">${p.role}</span><div class="grow"><div class="t">${esc(p.name)}${cards}</div><div class="s">${bits.join(' · ')}</div></div><div class="mfit" title="Fitness"><span class="sm num">${fit}</span><div class="bar"><i class="${fit < 70 ? 'r' : ''}" style="width:${fit}%"></i></div></div><span class="ratingchip ${ratingCls(p.rating)}">${p.rating == null ? '–' : p.rating.toFixed(1)}</span></button>`;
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
  if (m.hold && now >= m.hold.at) { m.paused = true; m.pauseWhy = m.hold.why; m.hold = null; m.dirty = true; render(); }
  if (!m.paused && !m.done && !m.hold) {
    m.t += dt;
    if (m.seg === 0 || m.t >= segMs(m)) {
      if (m.seg > 0) flush(m, m.seg * 5 + 1);
      if (!m.hold && m.st.done) { m.done = true; m.doneAt = now; m.dirty = true; updateDom(m); render(); }
      else if (!m.hold) {
        // Between phases everything simulated so far has been shown, so the assistant can read the engine state.
        if (m.insAt !== m.seg) think(m);
        if (!m.hold) {
          m.fit0 = snapFit(m.st);
          m.segEv = step(m.st); m.seg = m.st.seg; m.t = 0; m.possSide = m.st.log[m.seg - 1].poss >= 0.5 ? 0 : 1; m.dirty = true;
          m.fit1 = snapFit(m.st);
          for (const [id, f] of m.fit0) if (!m.fit1.has(id)) { const sd = m.st.sides.find(x => x.ps.has(id)), ps = sd?.ps.get(id); m.fit1.set(id, ps && ps.endFit !== ps.startFit ? ps.endFit : f); }
          m.fitKnown = new Map([...(m.fitKnown || []), ...m.fit1]);
        }
      }
    }
    if (!m.done && !m.hold && m.seg > 0 && m.t < segMs(m)) flush(m, (m.seg - 1) * 5 + (m.t / segMs(m)) * 5);
  }
  if (m.done && now - m.doneAt > 1800) { conclude(S); return; }
  animate(m, dt, now);
  draw(m, now);
  if (now - m.lastDom > 250 || m.dirty) { updateDom(m); m.lastDom = now; }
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

/** Reveal events up to the given match minute. Each event is revealed once. */
function flush(m, upTo) {
  while (m.segEv.length && m.segEv[0].min <= upTo) {
    const e = m.segEv.shift();
    if (e.type === 'ft' || e.type === 'kickoff') continue;
    m.revealed.push(e); m.dirty = true;
    if (e.type === 'goal') { m.score = e.score.slice(); m.flash = 1; }
    queueAnim(m, e);
    if (e.quiet) continue;
    const txt = commentary(e, m.names);
    if (txt) m.feed.unshift({ e, txt });
    const why = pauseReason(e, m.u, m.names, m.smart);
    if (why) { m.hold = { why, at: performance.now() + 1300 / Math.sqrt(m.speed) }; break; }
  }
  if (m.revealed.length && performance.now() - m.descAt > 4500 / m.speed) idleDesc(m);
}

// ---------- pitch visual model ----------
// Pitch coords: x 0..1 left→right (home attacks right), y 0..1 top→bottom.
// An attacker's "left" is the top of the screen for the home side and the bottom for the away side.
const laneY = (side, lane, r) => { const base = lane === 'left' ? 0.18 : lane === 'right' ? 0.82 : 0.5; const y = base + (r - 0.5) * 0.14; return side === 0 ? y : 1 - y; };
const fwdX = (side, depth) => (side === 0 ? depth : 1 - depth);
function slotPositions(side) {
  const roles = FORMATIONS[side.tactics.formation], used = new Set(), out = [];
  for (const pl of side.onPitch) {
    let k = roles.findIndex((r, i) => !used.has(i) && r[0] === pl.role);
    if (k < 0) k = roles.findIndex((r, i) => !used.has(i));
    used.add(k); out.push({ pl, slot: roles[k] || ['CM', 0.5, 0.5] });
  }
  return out;
}
function target(m, sideIdx, slot) {
  const [, x, y] = slot;
  const inPoss = m.possSide === sideIdx;
  const push = slot[0] === 'GK' ? 0 : inPoss ? 0.08 : -0.03;
  const depth = 0.04 + y * 0.52 + push;
  return sideIdx === 0 ? { x: depth, y: x } : { x: 1 - depth, y: 1 - x };
}
const posOf = (m, side, pid) => m.pos[side][pid];
function nearest(m, side, pt, roles) {
  let best = null, bd = 9;
  for (const { pl } of slotPositions(m.st.sides[side])) {
    if (roles && !roles.includes(pl.role)) continue;
    const p = posOf(m, side, pl.p.id); if (!p) continue;
    const d = (p.x - pt.x) ** 2 + (p.y - pt.y) ** 2; if (d < bd) { bd = d; best = pl; }
  }
  return best;
}
const teamWord = (m, side) => m.names[side];
function label(m, side, pid, name, ms) { if (pid) m.labels = [...m.labels.filter(l => l.pid !== pid), { side, pid, name: name.split(' ').slice(-1)[0], until: performance.now() + ms }]; }
function say(m, text) { m.desc = text; m.descAt = performance.now(); }

/** Turn a revealed engine event into a short animation. Quiet attacks are skipped when the queue is busy. */
function queueAnim(m, e) {
  const r = m.rnd, sp = 1 / m.speed, side = e.side, T = teamWord(m, side);
  if (e.type === 'attack') {
    if (m.tweens.length > 2) return;
    m.possSide = side;
    const lanePt = { x: fwdX(side, e.depth), y: laneY(side, e.lane, r.next()) };
    if (e.pid) { m.hl = { side, pid: e.pid, to: lanePt, until: performance.now() + 1400 * sp }; label(m, side, e.pid, e.name, 1400 * sp); }
    const mid = { x: fwdX(side, 0.45), y: laneY(side, e.lane === 'centre' ? 'centre' : e.lane, 0.5) * 0.6 + 0.2 };
    const clear = nearest(m, 1 - side, lanePt, ['CB', 'FB', 'WB', 'DM']);
    m.tweens.push({ to: mid, dur: 380 * sp }, { follow: [side, e.pid], to: lanePt, dur: 520 * sp }, { follow: clear ? [1 - side, clear.p.id] : null, to: { x: fwdX(side, 0.6), y: 0.5 }, dur: 420 * sp });
    say(m, e.atype === 'counter' ? `${T} launching a counter-attack.` : e.atype === 'press' ? `${T} win the ball high up the pitch.` : e.atype === 'direct' ? `${T} go long down the ${e.lane === 'centre' ? 'middle' : e.lane}.` : `${T} building an attack ${e.lane === 'centre' ? 'through the middle' : `down the ${e.lane}`}.`);
    return;
  }
  if (SHOT.has(e.type)) {
    m.tweens = [];
    m.possSide = side;
    const spot = side === 0 ? { x: e.y, y: e.x } : { x: 1 - e.y, y: 1 - e.x };
    const goalX = side === 0 ? 1 : 0, wing = { x: fwdX(side, 0.72), y: laneY(side, e.lane || 'centre', r.next()) };
    const gy = e.type === 'goal' ? 0.5 + (r.next() - 0.5) * 0.08 : e.type === 'miss' ? 0.5 + (r.next() < 0.5 ? -1 : 1) * (0.07 + r.next() * 0.06) : 0.5 + (r.next() - 0.5) * 0.05;
    const end = e.type === 'block' ? { x: spot.x + (goalX - spot.x) * 0.25, y: spot.y + (gy - spot.y) * 0.25 } : e.type === 'save' ? { x: goalX === 1 ? 0.965 : 0.035, y: gy } : { x: goalX === 1 ? 1.005 : -0.005, y: gy };
    if (!e.pen && e.atype !== 'setpiece') m.tweens.push({ to: wing, dur: 380 * sp });
    m.tweens.push({ to: spot, dur: 320 * sp }, { to: end, dur: 300 * sp, shot: true }, { to: end, dur: 500 * sp });
    m.hl = { side, pid: e.pid, to: spot, until: performance.now() + 1700 * sp };
    label(m, side, e.pid, e.name, 1900 * sp);
    if (e.type === 'save' && e.gkId) label(m, 1 - side, e.gkId, e.gk || '', 1600 * sp);
    if (e.type === 'block' && e.pid2) label(m, 1 - side, e.pid2, e.blocker || '', 1400 * sp);
    const who = e.name.split(' ').slice(-1)[0];
    say(m, e.type === 'goal' ? `Goal! ${e.name} scores for ${T}.` : e.pen ? `Penalty to ${T}: ${who} steps up.` : e.big ? (e.atype === 'counter' || e.atype === 'direct' ? `${who} through on goal…` : `Big chance for ${who}…`) : e.type === 'save' ? `${who} shoots; ${e.gk ? e.gk.split(' ').slice(-1)[0] : 'the keeper'} saves.` : e.type === 'block' ? `${who}'s shot is blocked.` : `${who} shoots wide.`);
    return;
  }
  if (e.type === 'corner') {
    m.possSide = side;
    const flag = { x: side === 0 ? 0.995 : 0.005, y: laneY(side, e.lane, 0.5) < 0.5 ? 0.01 : 0.99 };
    m.tweens.push({ to: flag, dur: 420 * sp }, { to: { x: fwdX(side, 0.9), y: 0.45 + r.next() * 0.1 }, dur: 520 * sp });
    say(m, `Corner to ${T}.`);
    return;
  }
  if (['yellow', 'red', 'injury', 'sub'].includes(e.type)) {
    label(m, side, e.pid, e.name, 2600 * sp);
    say(m, e.type === 'yellow' ? `Yellow card for ${e.name}.` : e.type === 'red' ? `${e.name} is sent off!` : e.type === 'injury' ? `${e.name} is down injured.` : `${T} substitution: ${e.name} on for ${e.name2}.`);
    return;
  }
  if (e.type === 'ht') say(m, 'Half-time.');
  if (e.type === 'tactic') say(m, `${T} change their approach.`);
}

/** When nothing has happened for a while, describe the general pattern of play. */
function idleDesc(m) {
  const now = curMin(m); if (now < 3) return;
  const idx = indexEvents(m.revealed), log = seenLog(m);
  let v = 0; for (let k = Math.max(1, now - 4); k <= now; k++) v += momentumAt(idx, log, k, m.u); v /= Math.min(5, now);
  const poss = log[log.length - 1]?.poss ?? 0.5, possU = m.u === 0 ? poss : 1 - poss, me = m.names[m.u], them = m.names[1 - m.u];
  say(m, v < -0.25 ? `${me} defending deep.` : v > 0.25 ? `${me} camped in the opposition half.` : possU > 0.57 ? `${me} controlling midfield.` : possU < 0.43 ? `${them} controlling midfield.` : 'The ball is being contested in midfield.');
}

function animate(m, dt, now) {
  const k = Math.min(1, dt / 260);
  for (const sideIdx of [0, 1]) {
    for (const { pl, slot } of slotPositions(m.st.sides[sideIdx])) {
      const id = pl.p.id, cur = m.pos[sideIdx][id] || (m.pos[sideIdx][id] = target(m, sideIdx, slot));
      let tg = target(m, sideIdx, slot);
      if (m.hl && m.hl.pid === id && m.hl.until > now) tg = m.hl.to;
      cur.x += (tg.x - cur.x) * k; cur.y += (tg.y - cur.y) * k;
    }
  }
  if (!m.tweens.length && !m.paused && !m.done) {
    // Between events the ball sits with a midfielder of the side in possession.
    const holder = nearest(m, m.possSide, { x: fwdX(m.possSide, 0.42), y: 0.5 }, ['CM', 'DM', 'AM', 'WM', 'CB']);
    if (holder) m.tweens.push({ follow: [m.possSide, holder.p.id], to: { x: 0.5, y: 0.5 }, dur: 900 / m.speed, idle: true });
  }
  const tw = m.tweens[0];
  if (tw && !m.paused) {
    tw.from ||= { ...m.ball }; tw.e = (tw.e || 0) + dt;
    const p = Math.min(1, tw.e / tw.dur), ease = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2;
    const to = (tw.follow && tw.follow[1] && posOf(m, tw.follow[0], tw.follow[1])) || tw.to;
    m.ball.x = tw.from.x + (to.x - tw.from.x) * ease; m.ball.y = tw.from.y + (to.y - tw.from.y) * ease;
    if (p >= 1) m.tweens.shift();
  }
  m.labels = m.labels.filter(l => l.until > now);
  if (m.flash > 0) m.flash = Math.max(0, m.flash - dt / 1400);
}

function draw(m, now) {
  const cv = m.cv; if (!cv || !cv.isConnected) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1), W = cv.clientWidth, H = cv.clientHeight;
  if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const css = getComputedStyle(document.documentElement), col = n => css.getPropertyValue(n).trim();
  const pad = 10, fw = W - pad * 2, fh = H - pad * 2, X = x => pad + x * fw, Y = y => pad + y * fh;
  g.clearRect(0, 0, W, H);
  // Pressure shading: where each side's attacks went in the last ten minutes, in the third they attack.
  const t = curMin(m), red = col('--red'), char = col('--char');
  for (const side of [0, 1]) {
    const z = laneShares(m.revealed, side, t - 10, t); if (z.total < 2) continue;
    for (const lane of ['left', 'centre', 'right']) {
      const share = z[lane] / z.total; if (share < 0.34) continue;
      const yc = laneY(side, lane, 0.5), x0 = side === 0 ? 2 / 3 : 0;
      g.globalAlpha = Math.min(0.11, 0.04 + (share - 0.3) * 0.18) * Math.min(1, z.total / 5);
      g.fillStyle = side === m.u ? red : char;
      g.fillRect(X(x0), Y(Math.max(0, yc - 0.18)), fw / 3, fh * Math.min(0.36, 1 - Math.max(0, yc - 0.18)));
    }
  }
  g.globalAlpha = 1;
  g.strokeStyle = col('--pitch-line'); g.lineWidth = 1.4;
  g.strokeRect(pad, pad, fw, fh);
  g.beginPath(); g.moveTo(X(0.5), pad); g.lineTo(X(0.5), pad + fh); g.stroke();
  g.beginPath(); g.arc(X(0.5), Y(0.5), fh * 0.16, 0, Math.PI * 2); g.stroke();
  for (const s of [0, 1]) {
    g.strokeRect(s ? X(1 - 0.16) : X(0), Y(0.22), fw * 0.16, fh * 0.56);
    g.strokeRect(s ? X(1 - 0.055) : X(0), Y(0.38), fw * 0.055, fh * 0.24);
  }
  const r = Math.max(5, Math.min(9, W / 48));
  for (const side of [0, 1]) {
    const fill = side === m.u ? red : char;
    for (const pl of m.st.sides[side].onPitch) {
      const p = m.pos[side][pl.p.id]; if (!p) continue;
      g.beginPath(); g.arc(X(p.x), Y(p.y), r, 0, Math.PI * 2);
      g.fillStyle = fill; g.globalAlpha = pl.role === 'GK' ? 0.75 : 1; g.fill(); g.globalAlpha = 1;
    }
  }
  // Ball
  g.beginPath(); g.arc(X(m.ball.x), Y(m.ball.y), r * 0.5, 0, Math.PI * 2); g.fillStyle = col('--ink'); g.fill();
  g.strokeStyle = col('--bg'); g.lineWidth = 1.2; g.stroke();
  // Names of players involved in the current event
  g.font = `600 ${Math.max(10, Math.min(13, W / 34))}px -apple-system, Inter, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'bottom';
  for (const l of m.labels) {
    const p = posOf(m, l.side, l.pid); if (!p) continue;
    const tx = Math.max(30, Math.min(W - 30, X(p.x))), ty = Y(p.y) - r - 3;
    g.fillStyle = col('--bg'); g.globalAlpha = 0.85; const tw = g.measureText(l.name).width + 8; g.fillRect(tx - tw / 2, ty - 15, tw, 15); g.globalAlpha = 1;
    g.fillStyle = l.side === m.u ? red : col('--ink'); g.fillText(l.name, tx, ty - 1);
  }
  if (m.flash > 0) {
    g.globalAlpha = Math.min(1, m.flash * 1.4); g.fillStyle = red; g.font = `800 ${Math.round(H * 0.2)}px -apple-system, Inter, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('GOAL', W / 2, H / 2); g.globalAlpha = 1;
  }
}

// ---------- controls ----------
export const matchAction = {
  mPause: () => { const m = window.__S.match; if (!m || m.done) return; if (m.hold) { m.hold = null; m.paused = true; } else m.paused = !m.paused; m.pauseWhy = null; m.sheetPaused = false; },
  mSmart: d => { const S = window.__S, m = S.match; S.prefs.smartPause = d.v; setPref('smartPause', d.v); if (m) m.smart = d.v; },
  mPSide: d => { const m = window.__S.match; if (m) { m.pside = +d.v; m._plH = null; } },
  mEvf: d => { const m = window.__S.match; if (m) { m.evf = d.k; m.dirty = true; } },
  mDismiss: d => { const m = window.__S.match; if (!m) return; m.dismissed[d.id] = m.st.minute + 15; m.ins = m.ins.filter(i => i.id !== d.id); m.dirty = true; },
  mAdvice: d => {
    const S = window.__S, m = S.match, i = m?.ins.find(x => x.id === d.id); if (!i || m.done) return;
    holdForSheet(m);
    if (i.act.type === 'sub') { m.subOut = i.act.out; m.suggestIn = i.act.in; S.sheet = { type: 'subs' }; }
    else { m.pendingT = { ...m.st.sides[m.u].tactics, ...i.act.tactics }; m.suggestT = true; S.sheet = { type: 'mtactics' }; }
  },
  mPlayer: d => { const S = window.__S; if (S.match) S.sheet = { type: 'mplayer', id: d.id, side: +d.side }; },
  mSpeedSheet: () => { const S = window.__S; if (!S.match || S.match.done) return; S.sheet = { type: 'mspeed' }; },
  mSpeed: d => { const S = window.__S, m = S.match; if (!m) return; S.sheet = null; if (d.v === 'instant') { m.paused = false; conclude(S); return; } m.speed = +d.v; },
  mTab: d => { const m = window.__S.match; if (m) { m.tab = d.k; m.dirty = true; } },
  mMark: d => { const m = window.__S.match; if (m) { m.markSel = m.markSel === +d.id ? null : +d.id; m.dirty = true; } },
  mHelp: () => { const S = window.__S, m = S.match; if (!m) return; if (!m.done) holdForSheet(m); S.sheet = { type: 'help', t: 'match' }; },
  mSubs: d => { const S = window.__S, m = S.match; if (!m || m.done) return; holdForSheet(m); m.subOut = d?.out || null; m.suggestIn = null; S.sheet = { type: 'subs' }; },
  mTactics: () => { const S = window.__S, m = S.match; if (!m || m.done) return; holdForSheet(m); m.pendingT = { ...m.st.sides[m.u].tactics }; m.suggestT = false; S.sheet = { type: 'mtactics' }; },
  mSubOut: d => { const m = window.__S.match; m.subOut = m.subOut === d.id ? null : d.id; m.suggestIn = null; },
  mSubIn: d => {
    const S = window.__S, m = S.match; if (!m.subOut || m.done) return;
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
  mApplyT: () => {
    const S = window.__S, m = S.match, cur = m.st.sides[m.u].tactics;
    if (JSON.stringify(cur) !== JSON.stringify(m.pendingT)) { userTactics(m.st, m.u, m.pendingT); revealAction(m, m.st.events[m.st.events.length - 1]); m.ins = m.ins.filter(i => i.act?.type !== 'tactics'); }
    S.sheet = null; releaseSheet(m);
  },
  resume: S => { if (S.match) releaseSheet(S.match); },
  speedSheet: S => {
    const m = S.match;
    return `<h3>Match speed</h3><div class="list">${SPEEDS.map(([v, l]) => `<button class="opt" data-act="mSpeed" data-v="${v}"><b class="spd">${v}×</b><div class="grow"><div>${l}</div><div class="sm muted" style="font-weight:400">About ${Math.round(BASE_MS * SEGMENTS / v / 1000)} seconds a match</div></div>${m.speed === v ? `<span class="red">${icon('check')}</span>` : ''}</button>`).join('')}
    <button class="opt" data-act="mSpeed" data-v="instant">${icon('bolt')}<div class="grow"><div>Instant result</div><div class="sm muted" style="font-weight:400">Play the rest now with your current team and tactics</div></div></button></div>
    <p class="note">Speed changes only how fast you watch. The match plays out the same way at every speed.</p>
    <div class="sm muted" style="margin:18px 0 6px">Smart Pause</div><div class="seg">${[['off', 'Off'], ['key', 'Key moments'], ['all', 'Plus advice']].map(([k, l]) => `<button class="${m.smart === k ? 'on' : ''}" data-act="mSmart" data-v="${k}">${l}</button>`).join('')}</div>
    <p class="note">Key moments: goals, red cards, injuries to your players and half-time. Plus advice also pauses when your assistant has strong advice.</p>`;
  },
  subSheet: S => subPitchSheet(S.match),
  tacticsSheet: S => {
    const m = S.match, t = m.pendingT;
    const seg = (k, opts) => `<div class="sm muted" style="margin:14px 0 6px">${{ mentality: 'Mentality', style: 'Playing style', press: 'Pressing', width: 'Width' }[k]}</div><div class="seg">${opts.map(o => `<button class="${t[k] === o ? 'on' : ''}" data-act="mSetT" data-k="${k}" data-v="${o}">${o}</button>`).join('')}</div>`;
    return `<h3>Tactics</h3><div class="chips">${[...FORMATION_NAMES, ...(FORMATIONS[CUSTOM] ? [CUSTOM] : [])].map(f => `<button class="chip ${t.formation === f ? 'on' : ''}" data-act="mSetT" data-k="formation" data-v="${f}">${formationLabel(f)}</button>`).join('')}</div>
    ${seg('mentality', OPTIONS.mentality)}${seg('style', OPTIONS.style)}${seg('press', OPTIONS.press)}${seg('width', OPTIONS.width)}
    ${m.suggestT ? '<p class="note red">Your assistant\'s suggestion is selected. Nothing changes until you tap Apply.</p>' : ''}<button class="btn" style="margin-top:18px" data-act="mApplyT">Apply</button><p class="note">Changes affect the match from the next five-minute phase; nothing already played is altered.</p>`;
  },
};
/** Sheets opened during play pause the match, and closing them resumes it only if it was running before. */
function holdForSheet(m) { m.sheetPaused = !m.paused && !m.hold; if (m.hold) { m.hold = null; } m.paused = true; }
function releaseSheet(m) { if (m.sheetPaused) { m.paused = false; m.pauseWhy = null; } m.sheetPaused = false; m.suggestIn = null; m.suggestT = false; }

const surnameOf = n => n.split(' ').slice(-1)[0];
const fitLabel = (p, role) => p.pos === role ? 'Natural' : familiarity(p.pos, role) >= 0.85 ? 'Can play' : 'Out of position';

/** Your players on the pitch, placed in the current formation's slots (from what has been shown so far). */
function pitchSlots(m) {
  const side = m.st.sides[m.u], slots = FORMATIONS[side.tactics.formation];
  const engRole = new Map(side.onPitch.map(x => [x.p.id, x.role]));
  const on = lp(m)[m.u].filter(p => p.onPitch).map(p => ({ ...p, role: engRole.get(p.id) || p.role }));
  const used = new Set(), out = slots.map(([role, x, y]) => ({ role, x, y, p: null }));
  for (const sl of out) { const p = on.find(q => !used.has(q.id) && q.role === sl.role); if (p) { sl.p = p; used.add(p.id); } }
  for (const sl of out) if (!sl.p) { const p = on.find(q => !used.has(q.id)); if (p) { sl.p = p; used.add(p.id); } }
  return out;
}

function subPitchSheet(m) {
  const side = m.st.sides[m.u], left = 5 - side.subsUsed, slots = pitchSlots(m);
  const W = 300, H = 390, px = x => 28 + x * (W - 56), py = y => H - 52 - Math.max(0, Math.min(1, (y - 0.05) / 0.77)) * (H - 96); // spread the formation over the whole box
  const marks = slots.map(sl => {
    const X = px(sl.x), Y = py(sl.y);
    if (!sl.p) return `<g class="sp empty"><circle cx="${X}" cy="${Y}" r="17"/><text x="${X}" y="${Y + 4}" class="so">–</text><text x="${X}" y="${Y + 31}" class="nm">${sl.role}</text></g>`;
    const p = sl.p, pi = m.pinfo.get(p.id), fit = Math.round(liveFit(m, p.id)), sel = m.subOut === p.id;
    const arc = 2 * Math.PI * 20, rc = ratingCls(p.rating);
    return `<g class="sp ${sel ? 'sel' : ''} ${sl.role === 'GK' ? 'gk' : ''}" data-act="mSubOut" data-id="${p.id}" role="button" aria-label="${esc(p.name)}, ${sl.role}, overall ${pi?.ovr}, rating ${p.rating == null ? 'none' : p.rating.toFixed(1)}, fitness ${fit}">
      <circle cx="${X}" cy="${Y}" r="25" class="hit"/>
      <circle cx="${X}" cy="${Y}" r="20" class="ring"/><circle cx="${X}" cy="${Y}" r="20" class="fit ${fit < 70 ? 'lo' : ''}" stroke-dasharray="${(arc * fit / 100).toFixed(1)} ${arc.toFixed(1)}" transform="rotate(-90 ${X} ${Y})"/>
      <circle cx="${X}" cy="${Y}" r="16.5" class="dot"/><text x="${X}" y="${Y + 5}" class="ovr">${pi?.ovr ?? ''}</text>
      <g class="rt ${rc}"><rect x="${X + 9}" y="${Y - 27}" width="26" height="15" rx="5"/><text x="${X + 22}" y="${Y - 16}">${p.rating == null ? '–' : p.rating.toFixed(1)}</text></g>
      ${p.yellow ? `<rect x="${X - 27}" y="${Y - 26}" width="8" height="11" rx="1.5" class="yc"/>` : ''}
      <text x="${X}" y="${Y + 34}" class="nm">${esc(surnameOf(p.name))}</text></g>`;
  }).join('');
  const pitch = `<svg class="subpitch" viewBox="0 0 ${W} ${H}" role="img" aria-label="Your team on the pitch">
    <rect x="6" y="6" width="${W - 12}" height="${H - 12}" rx="8" class="pf"/><line x1="6" y1="20" x2="${W - 6}" y2="20" class="pl"/>
    <path d="M${W / 2 - 50} ${H - 6}v-40h100v40M${W / 2 - 22} ${H - 6}v-14h44v14" class="pl"/><path d="M${W / 2 - 34} 20a34 34 0 0 0 68 0" class="pl"/>
    ${marks}</svg>`;
  const legend = '<div class="sublegend"><span><b class="k ovr">64</b> overall</span><span><b class="k rt">6.8</b> match rating</span><span><i class="k ring"></i> fitness</span></div>';
  let lower;
  const sel = m.subOut && slots.find(sl => sl.p?.id === m.subOut);
  if (!left) lower = '<p class="note">You have used all five substitutions.</p>';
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

/** Player panel: one player's match so far. */
export function playerSheet(S) {
  const m = S.match, d = S.sheet; if (!m) return '';
  const p = lp(m)[d.side].find(x => x.id === d.id), pi = m.pinfo.get(d.id); if (!p) return '<h3>Player</h3><p>Not involved yet.</p>';
  const fit = Math.round(liveFit(m, p.id)), gk = p.role === 'GK';
  const cell = (l, v) => `<div><span class="sm muted">${l}</span><b class="num">${v}</b></div>`;
  const cells = [cell('Minutes', p.mins), cell('Goals', p.goals), cell('Assists', p.assists), cell('Shots', `${p.shots}${p.shots ? ` (${p.onT} on target)` : ''}`), cell('xG', p.xg.toFixed(2)), cell('Key passes', p.keyPasses), cell('Blocks', p.tackles), gk ? cell('Saves', p.saves) : '', cell('Conceded while on', p.conceded), cell('Cards', p.red ? 'Red' : p.yellow ? 'Yellow' : 'None')].join('');
  const canSub = d.side === m.u && p.onPitch && !m.done && m.st.sides[m.u].subsUsed < 5;
  return `<div class="pp-head"><div class="grow"><h3 style="margin:0">${esc(p.name)}</h3><div class="sm muted">${esc(m.names[d.side])} · ${p.role}${pi && pi.pos !== p.role ? ` (natural ${pi.pos})` : ''}${pi ? ` · OVR ${pi.ovr} · age ${pi.age}` : ''}</div></div><span class="ratingchip ${ratingCls(p.rating)}" style="font-size:20px">${p.rating == null ? '–' : p.rating.toFixed(1)}</span></div>
  <div class="mfit wide"><span class="sm">Fitness <b class="num">${fit}</b></span><div class="bar"><i class="${fit < 70 ? 'r' : ''}" style="width:${fit}%"></i></div></div>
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
  queueAnim(m, ev);
}
