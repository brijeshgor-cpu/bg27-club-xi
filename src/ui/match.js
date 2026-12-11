// Live match screen. Drives the engine segment by segment and shows only what the engine produced:
// the scoreline, momentum, pitch animations, statistics and commentary all read the same revealed events.
// Animations use their own seeded random stream and never feed back into the simulation.
import * as C from '../core/career.js';
import { createMatch, step, finish, userSub, userTactics, commentary, SEGMENTS } from '../core/engine.js';
import { FORMATIONS, FORMATION_NAMES, roleRating, familiarity } from '../core/player.js';
import { OPTIONS } from '../core/tactics.js';
import { managerReview } from '../core/review.js';
import { indexEvents, momentumBars, momentumSummary, markers, laneShares, momentumAt } from '../core/momentum.js';
import { RNG } from '../core/rng.js';
import { icon } from './icons.js';
import { badge } from './badge.js';
import { esc } from './util.js';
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
const curMin = m => (m.done ? 90 : Math.min(90, Math.floor(m.seg ? (m.seg - 1) * 5 + (m.t / segMs(m)) * 5 : 0)));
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
const avgFit = (m, i) => { const op = m.st.sides[i].onPitch; return op.reduce((t, x) => t + x.fit, 0) / Math.max(1, op.length); };
function possNow(m) {
  const log = m.st.log; if (!log.length) return 50;
  const done = m.seg - 1, cur = log[m.seg - 1];
  let sum = 0; for (let i = 0; i < done; i++) sum += log[i].poss;
  const w = m.t / segMs(m);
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
  const tabs = [['live', 'Live'], ['stats', 'Stats'], ['events', 'Events']];
  let body = '';
  if (m.tab === 'live') body = `<div class="mlive">
    <section class="mcard"><div class="mmh"><b>Match momentum</b><span id="mmomsum" class="sm muted"></span></div><div id="mmom" class="mmom"></div><div id="mmark" class="mmark"></div></section>
    <section class="mcard"><canvas class="mcanvas" id="mcv" aria-label="Live pitch"></canvas><div id="mdesc" class="mdesc"></div><div id="mlast" class="mlast"></div></section>
    <section class="mcard"><div class="mrow"><b>Match statistics</b></div><div id="mstats"></div></section></div>`;
  else if (m.tab === 'stats') body = '<section class="mcard"><div id="mstats"></div></section><section class="mcard"><div class="mrow"><b>Attack routes</b><span class="sm muted">share of attacks</span></div><div id="mroutes"></div></section>';
  else body = '<section class="mcard"><div class="feed" id="mfeed"></div></section>';
  return `<main class="full match">
  <div class="mhead2" id="mhead">
    <div class="mrow sm"><span class="muted up">${esc(compLabel(m))}</span><span id="mclock" class="mclock"></span></div>
    <div class="mteams"><div class="team">${badge(h, 32, { user: m.u === 0 })}<span>${esc(h.name)}<i id="mred0" class="redc"></i></span></div><div id="mscore" class="score2">0 : 0</div><div class="team">${badge(a, 32, { user: m.u === 1 })}<span>${esc(a.name)}<i id="mred1" class="redc"></i></span></div></div>
    <div class="mscorers"><div id="msc0"></div><div id="msc1"></div></div>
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
    if (routes) routes.innerHTML = [m.u, 1 - m.u].map(s => { const z = laneShares(m.revealed, s, 0, 90), t = z.total || 1; return `<div class="sline"><div class="mrow"><b>${esc(m.names[s])}</b><span class="sm muted">${Math.round(z.left / t * 100)}% left · ${Math.round(z.centre / t * 100)}% centre · ${Math.round(z.right / t * 100)}% right</span></div><div class="lanes ${s === m.u ? 'me' : ''}"><i style="flex:${z.left + 0.01}"></i><i style="flex:${z.centre + 0.01}"></i><i style="flex:${z.right + 0.01}"></i></div></div>`; }).join('');
    const f = document.getElementById('mfeed');
    if (f) f.innerHTML = m.feed.map(({ e, txt }) => `<div class="ev ${e.type === 'goal' ? 'goal' : ''}"><span class="m">${e.min}'</span><span class="evi ${e.type}${e.side === m.u ? ' me' : ''}"></span><span>${esc(txt)}</span></div>`).join('') || '<div class="ev"><span class="m">0\'</span><span>The teams are out. Kick-off is moments away.</span></div>';
    const last = document.getElementById('mlast');
    if (last) last.innerHTML = m.feed[0] ? `<span class="m">${m.feed[0].e.min}'</span> ${esc(m.feed[0].txt)}` : '';
    m.dirty = false;
  }
  const d = document.getElementById('mdesc'); if (d) d.textContent = m.desc;
}

// ---------- main loop ----------
function loop(S, now) {
  const m = S.match; if (!m || m.applied) return;
  const dt = Math.min(100, now - m.last); m.last = now;
  if (!m.paused && !m.done) {
    m.t += dt;
    if (m.seg === 0 || m.t >= segMs(m)) {
      if (m.seg > 0) flush(m, m.seg * 5 + 1);
      if (m.st.done) { m.done = true; m.doneAt = now; m.dirty = true; updateDom(m); render(); }
      else { m.segEv = step(m.st); m.seg = m.st.seg; m.t = 0; m.possSide = m.st.log[m.seg - 1].poss >= 0.5 ? 0 : 1; m.dirty = true; }
    }
    if (!m.done) flush(m, (m.seg - 1) * 5 + (m.t / segMs(m)) * 5);
  }
  if (m.done && now - m.doneAt > 1800) { conclude(S); return; }
  animate(m, dt, now);
  draw(m, now);
  if (now - m.lastDom > 250 || m.dirty) { updateDom(m); m.lastDom = now; }
  m.raf = requestAnimationFrame(t => loop(S, t));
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
  mPause: () => { const m = window.__S.match; if (!m || m.done) return; m.paused = !m.paused; },
  mSpeedSheet: () => { const S = window.__S; if (!S.match || S.match.done) return; S.sheet = { type: 'mspeed' }; },
  mSpeed: d => { const S = window.__S, m = S.match; if (!m) return; S.sheet = null; if (d.v === 'instant') { m.paused = false; conclude(S); return; } m.speed = +d.v; },
  mTab: d => { const m = window.__S.match; if (m) { m.tab = d.k; m.dirty = true; } },
  mMark: d => { const m = window.__S.match; if (m) { m.markSel = m.markSel === +d.id ? null : +d.id; m.dirty = true; } },
  mSubs: () => { const S = window.__S, m = S.match; if (!m || m.done) return; m.paused = true; m.subOut = null; S.sheet = { type: 'subs' }; },
  mTactics: () => { const S = window.__S, m = S.match; if (!m || m.done) return; m.paused = true; m.pendingT = { ...m.st.sides[m.u].tactics }; S.sheet = { type: 'mtactics' }; },
  mSubOut: d => { const m = window.__S.match; m.subOut = d.id; },
  mSubIn: d => {
    const S = window.__S, m = S.match; if (!m.subOut) return;
    const ok = userSub(m.st, m.u, m.subOut, d.id);
    if (ok) { const ev = m.st.events[m.st.events.length - 1]; revealAction(m, ev); }
    m.subOut = null; S.sheet = null; m.paused = false;
  },
  mSetT: d => { const m = window.__S.match; m.pendingT[d.k] = d.v; },
  mApplyT: () => {
    const S = window.__S, m = S.match, cur = m.st.sides[m.u].tactics;
    if (JSON.stringify(cur) !== JSON.stringify(m.pendingT)) { userTactics(m.st, m.u, m.pendingT); revealAction(m, m.st.events[m.st.events.length - 1]); }
    S.sheet = null; m.paused = false;
  },
  resume: S => { if (S.match) S.match.paused = false; },
  speedSheet: S => {
    const m = S.match;
    return `<h3>Match speed</h3><div class="list">${SPEEDS.map(([v, l]) => `<button class="opt" data-act="mSpeed" data-v="${v}"><b class="spd">${v}×</b><div class="grow"><div>${l}</div><div class="sm muted" style="font-weight:400">About ${Math.round(BASE_MS * SEGMENTS / v / 1000)} seconds a match</div></div>${m.speed === v ? `<span class="red">${icon('check')}</span>` : ''}</button>`).join('')}
    <button class="opt" data-act="mSpeed" data-v="instant">${icon('bolt')}<div class="grow"><div>Instant result</div><div class="sm muted" style="font-weight:400">Play the rest now with your current team and tactics</div></div></button></div>
    <p class="note">Speed changes only how fast you watch. The match plays out the same way at every speed.</p>`;
  },
  subSheet: S => {
    const m = S.match, side = m.st.sides[m.u];
    const left = 5 - side.subsUsed;
    if (!left) return '<h3>Substitutions</h3><p>You have used all five substitutions.</p>';
    if (!m.subOut) return `<h3>Who comes off? <small class="muted" style="font-size:14px">${left} left</small></h3><div class="list">${side.onPitch.map(x => `<button class="li" data-act="mSubOut" data-id="${x.p.id}"><span class="pos ${x.role === 'GK' ? 'GK' : ''}">${x.role}</span><div class="grow"><div class="t">${esc(x.p.name)}${x.yellow ? ' <span class="tag" style="background:#F5C400;color:#111">YC</span>' : ''}</div><div class="s">Fitness ${Math.round(x.fit)}</div></div><div style="width:60px"><div class="bar"><i class="${x.fit < 65 ? 'r' : ''}" style="width:${x.fit}%"></i></div></div></button>`).join('')}</div>`;
    const out = side.onPitch.find(x => x.p.id === m.subOut);
    const bench = side.bench.filter(p => !side.usedBench.has(p.id)).sort((x, y) => roleRating(y, out.role) * familiarity(y.pos, out.role) - roleRating(x, out.role) * familiarity(x.pos, out.role));
    return `<h3>Replace ${esc(out.p.name.split(' ').slice(-1)[0])}</h3><div class="list">${bench.map(p => `<button class="li" data-act="mSubIn" data-id="${p.id}"><span class="pos ${p.pos}">${p.pos}</span><div class="grow"><div class="t">${esc(p.name)}</div><div class="s">Fitness ${p.fitness} · plays ${out.role}</div></div><span class="ovr num">${p.ovr}</span></button>`).join('') || '<div class="empty">No substitutes available</div>'}</div><p class="note">The substitute takes the ${out.role} role.</p>`;
  },
  tacticsSheet: S => {
    const m = S.match, t = m.pendingT;
    const seg = (k, opts) => `<div class="sm muted" style="margin:14px 0 6px">${{ mentality: 'Mentality', style: 'Playing style', press: 'Pressing', width: 'Width' }[k]}</div><div class="seg">${opts.map(o => `<button class="${t[k] === o ? 'on' : ''}" data-act="mSetT" data-k="${k}" data-v="${o}">${o}</button>`).join('')}</div>`;
    return `<h3>Tactics</h3><div class="chips">${FORMATION_NAMES.map(f => `<button class="chip ${t.formation === f ? 'on' : ''}" data-act="mSetT" data-k="formation" data-v="${f}">${f}</button>`).join('')}</div>
    ${seg('mentality', OPTIONS.mentality)}${seg('style', OPTIONS.style)}${seg('press', OPTIONS.press)}${seg('width', OPTIONS.width)}
    <button class="btn" style="margin-top:18px" data-act="mApplyT">Apply</button><p class="note">Changes affect the match from the next five-minute phase; nothing already played is altered.</p>`;
  },
};
/** A manager action is an engine event too; show it straight away (it carries the minute the engine recorded). */
function revealAction(m, ev) {
  if (!ev || m.revealed.includes(ev)) return;
  m.segEv = m.segEv.filter(e => e !== ev);
  m.revealed.push(ev); m.feed.unshift({ e: ev, txt: commentary(ev, m.names) }); m.dirty = true;
  queueAnim(m, ev);
}
