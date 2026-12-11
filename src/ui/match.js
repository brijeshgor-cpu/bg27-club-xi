// Live match screen. Drives the engine segment by segment and visualises the events it produces.
import * as C from '../core/career.js';
import { createMatch, step, finish, userSub, userTactics, commentary, SEGMENTS } from '../core/engine.js';
import { FORMATIONS, FORMATION_NAMES, roleRating, familiarity } from '../core/player.js';
import { OPTIONS } from '../core/tactics.js';
import { managerReview } from '../core/review.js';
import { icon } from './icons.js';
import { badge } from './badge.js';
import { esc } from './util.js';
import { render, autosave, toast } from './app.js';

const SEG_MS = { interactive: 2500, quick: 820 };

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
  const m = { cfg, st, mode, u: cfg.userSide, names, before, seg: 0, t: 0, segEv: [], shown: [], feed: [], stats: [mkStats(), mkStats()], score: [0, 0], paused: false, speed: 1, tab: 'match', done: false, applied: false, pos: [{}, {}], ball: { x: 0.5, y: 0.5 }, tweens: [], hl: null, idle: 0, possSide: 0, flash: 0, lastDom: 0 };
  S.match = m;
  if (mode === 'instant') { conclude(S); return; }
  S.view = 'match';
  render();
}
const mkStats = () => ({ shots: 0, onT: 0, xg: 0, corners: 0, yellows: 0, reds: 0 });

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

// ---------- rendering ----------
export function renderMatch(S) {
  const m = S.match; if (!m) return '';
  const [h, a] = [m.cfg.home.club, m.cfg.away.club];
  const tactics = m.st.sides[m.u].tactics;
  return `<header class="top"><button class="iconbtn" data-act="mPause" aria-label="${m.paused ? 'Resume' : 'Pause'}">${icon(m.paused ? 'play' : 'pause')}</button><h1>Match</h1><div><button class="iconbtn" data-act="mSpeed" aria-label="Speed"><b style="font-size:15px">${m.speed}×</b></button></div></header>
  <main class="full">
  <div class="mhead"><div class="team">${badge(h, 52, { user: m.u === 0 })}<span>${esc(h.name)}</span></div>
    <div><span id="mclock" class="live">LIVE 0'</span><div id="mscore" class="score">0 – 0</div></div>
    <div class="team">${badge(a, 52, { user: m.u === 1 })}<span>${esc(a.name)}</span></div></div>
  <div class="seg" style="margin-top:16px">${[['match', 'Match'], ['stats', 'Stats'], ['events', 'Events']].map(([k, l]) => `<button class="${m.tab === k ? 'on' : ''}" data-act="mTab" data-k="${k}">${l}</button>`).join('')}</div>
  <div id="mbody">${m.tab === 'match' ? '<canvas class="mcanvas" id="mcv" aria-label="Live pitch"></canvas><div id="mstats"></div><div class="feed" id="mfeed"></div>' : '<div id="mstats"></div><div class="feed" id="mfeed"></div>'}</div>
  <div class="ctrls"><button class="ctrl" data-act="mSubs">${icon('swap')}<span>Substitute</span></button><button class="ctrl" data-act="mTactics">${icon('sliders')}<span>Tactics</span></button>
    <button class="ctrl ${tactics.mentality === 'Attacking' ? 'on' : ''}" data-act="mMent">${icon(tactics.mentality === 'Defensive' ? 'shield' : tactics.mentality === 'Attacking' ? 'ff' : 'pulse')}<span>${tactics.mentality}</span></button></div>
  <div class="mtools"><button class="btn ghost sm" data-act="mSkip">${icon('ff')} Skip to result</button></div>
  </main>`;
}
renderMatch.mount = S => {
  const m = S.match; if (!m) return;
  m.cv = document.getElementById('mcv');
  updateDom(m, true);
  if (!m.raf) { m.last = performance.now(); m.raf = requestAnimationFrame(t => loop(S, t)); }
};

function updateDom(m, full) {
  const clock = document.getElementById('mclock'); if (!clock) return;
  const min = Math.min(90, Math.floor(m.seg ? (m.seg - 1) * 5 + (m.t / segMs(m)) * 5 : 0));
  clock.textContent = m.done ? 'FULL TIME' : `${m.paused ? 'PAUSED' : 'LIVE'} ${min}'`;
  clock.classList.toggle('ft', m.done);
  document.getElementById('mscore').textContent = `${m.score[0]} – ${m.score[1]}`;
  const s = m.stats, possH = possNow(m);
  const sl = (l, a, b, fmt = v => v) => { const t = a + b || 1; return `<div class="statline"><div class="row"><b class="num">${fmt(a)}</b><span>${l}</span><b class="num" style="text-align:right">${fmt(b)}</b></div><div class="dual"><i style="flex:${a / t + 0.0001}"></i><i style="flex:${b / t + 0.0001}"></i></div></div>`; };
  const statsEl = document.getElementById('mstats');
  if (statsEl) {
    const rows = [sl('Possession', possH, 100 - possH, v => `${Math.round(v)}%`), sl('Shots', s[0].shots, s[1].shots), sl('xG', s[0].xg, s[1].xg, v => v.toFixed(2))];
    if (m.tab === 'stats') rows.push(sl('On target', s[0].onT, s[1].onT), sl('Corners', s[0].corners, s[1].corners), sl('Yellow cards', s[0].yellows, s[1].yellows), sl('Red cards', s[0].reds, s[1].reds),
      sl('Fitness', avgFit(m, 0), avgFit(m, 1), v => Math.round(v)), sl('Subs used', m.st.sides[0].subsUsed, m.st.sides[1].subsUsed));
    statsEl.innerHTML = rows.join('');
  }
  if (full || m.feedDirty) {
    const f = document.getElementById('mfeed');
    if (f) {
      const list = m.tab === 'events' ? m.feed.filter(e => e.e.type !== 'miss' && e.e.type !== 'block' || e.e.xg > 0.25) : m.feed.slice(0, m.tab === 'match' ? 4 : 8);
      f.innerHTML = list.map(({ e, txt }) => `<div class="ev ${e.type === 'goal' ? 'goal' : ''}"><span class="m">${e.min}'</span><span>${esc(txt)}</span></div>`).join('') || '<div class="ev"><span class="m">0\'</span><span>The teams are out. Kick-off is moments away.</span></div>';
    }
    m.feedDirty = false;
  }
}
const avgFit = (m, i) => { const op = m.st.sides[i].onPitch; return op.reduce((t, x) => t + x.fit, 0) / Math.max(1, op.length); };
function possNow(m) {
  const log = m.st.log; if (!log.length) return 50;
  const done = m.seg - 1, cur = log[m.seg - 1];
  let sum = 0; for (let i = 0; i < done; i++) sum += log[i].poss;
  const w = m.t / segMs(m);
  return ((sum + (cur ? cur.poss * w : 0)) / Math.max(0.001, done + (cur ? w : 0))) * 100 || 50;
}
const segMs = m => SEG_MS[m.mode] / m.speed;

// ---------- main loop ----------
function loop(S, now) {
  const m = S.match; if (!m || m.applied) return;
  const dt = Math.min(100, now - m.last); m.last = now;
  if (!m.paused && !m.done) {
    m.t += dt;
    if (m.seg === 0 || m.t >= segMs(m)) {
      if (m.seg > 0) flush(m, m.seg * 5 + 1);
      if (m.st.done) { m.done = true; m.doneAt = now; updateDom(m, true); }
      else { m.segEv = step(m.st); m.seg = m.st.seg; m.t = 0; m.possSide = m.st.log[m.seg - 1].poss >= 0.5 ? 0 : 1; }
    }
    if (!m.done) flush(m, (m.seg - 1) * 5 + (m.t / segMs(m)) * 5 + 0.6);
  }
  if (m.done && now - m.doneAt > 1600) { conclude(S); return; }
  animate(m, dt);
  draw(m);
  if (now - m.lastDom > 250 || m.feedDirty) { updateDom(m, false); m.lastDom = now; }
  m.raf = requestAnimationFrame(t => loop(S, t));
}

/** Reveal events up to the given match minute. */
function flush(m, upTo) {
  while (m.segEv.length && m.segEv[0].min <= upTo) {
    const e = m.segEv.shift();
    if (e.type === 'ft' || e.type === 'kickoff') continue;
    const s = e.side != null ? m.stats[e.side] : null;
    if (['goal', 'save', 'miss', 'block'].includes(e.type)) { s.shots++; s.xg += e.xg; if (e.type !== 'miss' && e.type !== 'block') s.onT++; shotAnim(m, e); }
    if (e.type === 'goal') { m.score = e.score.slice(); m.flash = 1; }
    if (e.type === 'yellow') s.yellows++;
    if (e.type === 'red') s.reds++;
    if (e.type === 'attack') { attackAnim(m, e); continue; }
    if (e.type === 'save' && Math.random() < 0.35) s.corners++;
    const txt = commentary(e, m.names);
    if (txt) { m.feed.unshift({ e, txt }); m.feedDirty = true; }
  }
}

// ---------- pitch visual model ----------
// Pitch coords: X 0..1 left→right (home attacks right), Y 0..1 top→bottom.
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
  const push = slot[0] === 'GK' ? 0 : inPoss ? 0.07 : -0.03;
  const depth = 0.04 + y * 0.52 + push;
  return sideIdx === 0 ? { x: depth, y: x } : { x: 1 - depth, y: 1 - x };
}
function animate(m, dt) {
  const k = Math.min(1, dt / 260);
  for (const sideIdx of [0, 1]) {
    for (const { pl, slot } of slotPositions(m.st.sides[sideIdx])) {
      const id = pl.p.id, cur = m.pos[sideIdx][id] || (m.pos[sideIdx][id] = target(m, sideIdx, slot));
      let tg = target(m, sideIdx, slot);
      if (m.hl && m.hl.pid === id && m.hl.until > performance.now()) tg = m.hl.to;
      cur.x += (tg.x - cur.x) * k; cur.y += (tg.y - cur.y) * k;
    }
  }
  // Ball
  if (!m.tweens.length) {
    m.idle -= dt;
    if (m.idle <= 0 && !m.paused && !m.done) {
      const side = Math.random() < (m.st.log[m.seg - 1]?.poss ?? 0.5) ? 0 : 1;
      const ids = Object.keys(m.pos[side]).filter(id => m.st.sides[side].onPitch.some(x => x.p.id === id && x.role !== 'GK'));
      const id = ids[Math.floor(Math.random() * ids.length)];
      if (id) m.tweens.push({ to: { ...m.pos[side][id] }, dur: 550, follow: [side, id] });
      m.idle = 650 / m.speed;
    }
  }
  const tw = m.tweens[0];
  if (tw) {
    tw.from ||= { ...m.ball }; tw.e = (tw.e || 0) + dt * Math.max(1, m.speed * 0.8);
    const p = Math.min(1, tw.e / tw.dur), ease = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2;
    const to = tw.follow ? m.pos[tw.follow[0]][tw.follow[1]] || tw.to : tw.to;
    m.ball.x = tw.from.x + (to.x - tw.from.x) * ease; m.ball.y = tw.from.y + (to.y - tw.from.y) * ease;
    if (p >= 1) m.tweens.shift();
  }
  if (m.flash > 0) m.flash = Math.max(0, m.flash - dt / 1400);
}
const toPitch = (side, sx, sy) => (side === 0 ? { x: sy, y: sx } : { x: 1 - sy, y: 1 - sx });
function shotAnim(m, e) {
  const spot = toPitch(e.side, e.x, e.y), goalX = e.side === 0 ? 1 : 0;
  const gy = e.type === 'goal' ? 0.5 + (Math.random() - 0.5) * 0.08 : e.type === 'miss' ? 0.5 + (Math.random() < 0.5 ? -1 : 1) * (0.07 + Math.random() * 0.06) : 0.5 + (Math.random() - 0.5) * 0.05;
  const end = e.type === 'block' ? { x: spot.x + (goalX - spot.x) * 0.25, y: spot.y + (gy - spot.y) * 0.25 } : e.type === 'save' ? { x: goalX === 1 ? 0.965 : 0.035, y: gy } : { x: goalX === 1 ? 1.005 : -0.005, y: gy };
  m.tweens = [{ to: { x: spot.x - (goalX === 1 ? 0.05 : -0.05), y: spot.y }, dur: 420 }, { to: spot, dur: 260 }, { to: end, dur: 300, shot: true }, { to: end, dur: 450 }];
  m.hl = { pid: e.pid, to: spot, until: performance.now() + 1600 / m.speed, side: e.side, type: e.type };
}
function attackAnim(m, e) {
  if (m.tweens.length) return;
  const x = e.side === 0 ? 0.72 + Math.random() * 0.12 : 0.16 + Math.random() * 0.12;
  m.tweens.push({ to: { x, y: 0.2 + Math.random() * 0.6 }, dur: 600 });
}

function draw(m) {
  const cv = m.cv; if (!cv || !cv.isConnected) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1), W = cv.clientWidth, H = cv.clientHeight;
  if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const css = getComputedStyle(document.documentElement);
  const col = n => css.getPropertyValue(n).trim();
  const pad = 10, fw = W - pad * 2, fh = H - pad * 2, X = x => pad + x * fw, Y = y => pad + y * fh;
  g.clearRect(0, 0, W, H);
  g.strokeStyle = col('--pitch-line'); g.lineWidth = 1.4;
  g.strokeRect(pad, pad, fw, fh);
  g.beginPath(); g.moveTo(X(0.5), pad); g.lineTo(X(0.5), pad + fh); g.stroke();
  g.beginPath(); g.arc(X(0.5), Y(0.5), fh * 0.16, 0, Math.PI * 2); g.stroke();
  for (const s of [0, 1]) {
    const bx = s ? X(1 - 0.16) : X(0), dw = fw * 0.16;
    g.strokeRect(bx, Y(0.22), dw, fh * 0.56);
    g.strokeRect(s ? X(1 - 0.055) : X(0), Y(0.38), fw * 0.055, fh * 0.24);
  }
  const red = col('--red'), char = col('--char');
  const r = Math.max(5, Math.min(9, W / 48));
  for (const side of [0, 1]) {
    const isUser = side === m.u, fill = isUser ? red : char;
    for (const pl of m.st.sides[side].onPitch) {
      const p = m.pos[side][pl.p.id]; if (!p) continue;
      g.beginPath(); g.arc(X(p.x), Y(p.y), r, 0, Math.PI * 2);
      g.fillStyle = fill; g.globalAlpha = pl.role === 'GK' ? 0.75 : 1; g.fill(); g.globalAlpha = 1;
      if (m.hl && m.hl.pid === pl.p.id && m.hl.until > performance.now()) { g.beginPath(); g.arc(X(p.x), Y(p.y), r + 4, 0, Math.PI * 2); g.strokeStyle = fill; g.lineWidth = 1.5; g.stroke(); }
    }
  }
  // Ball with soft halo
  g.beginPath(); g.arc(X(m.ball.x), Y(m.ball.y), r * 1.3, 0, Math.PI * 2); g.fillStyle = 'rgba(230,0,35,.18)'; g.fill();
  g.beginPath(); g.arc(X(m.ball.x), Y(m.ball.y), r * 0.55, 0, Math.PI * 2); g.fillStyle = '#fff'; g.fill(); g.strokeStyle = red; g.lineWidth = 1.6; g.stroke();
  if (m.flash > 0) {
    g.globalAlpha = Math.min(1, m.flash * 1.4); g.fillStyle = red; g.font = `800 ${Math.round(H * 0.2)}px -apple-system, Inter, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('GOAL', W / 2, H / 2); g.globalAlpha = 1;
  }
}

// ---------- controls ----------
export const matchAction = {
  mPause: (d, _el) => { const m = window.__S.match; if (!m) return; m.paused = !m.paused; },
  mSpeed: () => { const m = window.__S.match; if (!m) return; m.speed = m.speed === 1 ? 2 : m.speed === 2 ? 4 : 1; },
  mTab: d => { const m = window.__S.match; if (m) m.tab = d.k; },
  mSkip: () => { const m = window.__S.match; if (!m) return; m.paused = false; conclude(window.__S); },
  mSubs: () => { const S = window.__S, m = S.match; if (!m || m.done) return; m.paused = true; m.subOut = null; S.sheet = { type: 'subs' }; },
  mTactics: () => { const S = window.__S, m = S.match; if (!m || m.done) return; m.paused = true; m.pendingT = { ...m.st.sides[m.u].tactics }; S.sheet = { type: 'mtactics' }; },
  mMent: () => {
    const m = window.__S.match; if (!m || m.done) return;
    const cur = m.st.sides[m.u].tactics.mentality, order = ['Defensive', 'Balanced', 'Attacking'];
    const next = order[(order.indexOf(cur) + 1) % 3];
    userTactics(m.st, m.u, { mentality: next });
    pushNote(m, `You switch to a ${next.toLowerCase()} mentality.`);
  },
  mSubOut: d => { const m = window.__S.match; m.subOut = d.id; },
  mSubIn: d => {
    const S = window.__S, m = S.match; if (!m.subOut) return;
    const ok = userSub(m.st, m.u, m.subOut, d.id);
    if (ok) { const ev = m.st.events[m.st.events.length - 1]; m.feed.unshift({ e: ev, txt: commentary(ev, m.names) }); m.feedDirty = true; }
    m.subOut = null; S.sheet = null; m.paused = false;
  },
  mSetT: d => { const m = window.__S.match; m.pendingT[d.k] = d.v; },
  mApplyT: () => {
    const S = window.__S, m = S.match, cur = m.st.sides[m.u].tactics;
    if (JSON.stringify(cur) !== JSON.stringify(m.pendingT)) { userTactics(m.st, m.u, m.pendingT); pushNote(m, 'Tactical change made. It takes effect from the next phase of play.'); }
    S.sheet = null; m.paused = false;
  },
  resume: S => { if (S.match) S.match.paused = false; },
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
    <button class="btn" style="margin-top:18px" data-act="mApplyT">Apply</button>`;
  },
};
function pushNote(m, txt) { m.feed.unshift({ e: { min: Math.max(0, m.st.minute), type: 'note' }, txt }); m.feedDirty = true; }
void SEGMENTS;
