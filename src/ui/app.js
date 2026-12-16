// BG27 Club XI: UI controller. All game rules live in src/core; this file only renders and dispatches.
import * as C from '../core/career.js';
import * as Save from '../core/save.js';
import { FORMATIONS, FORMATION_NAMES, POS_LABEL, familiarity, roleRating, formIndex, CUSTOM, ZONE_OF, ZONES, placeIn, setCustomFormation, formationLabel, traitsOf, TRAITS } from '../core/player.js';
import { OPTIONS, assess, projectXg, RUNS, RUN_FOR, runOf, tacticFam } from '../core/tactics.js';
import { lineupRatings, available } from '../core/ai.js';
import { outcomeProbs } from '../core/review.js';
import { TRAINING, INTENSITY } from '../core/development.js';
import * as IF from '../core/infra.js';
import { askingPrice, potentialRange, willJoin, fmtMoney, WINDOW, MAX_SQUAD, MIN_SQUAD } from '../core/transfers.js';
import * as N from '../core/negotiation.js';
import * as R from '../core/reports.js';
import * as L from '../core/ledger.js';
import * as MD from '../core/matchday.js';
import * as CM from '../core/commercial.js';
import * as ST from '../core/strategy.js';
import * as WI from '../core/whatif.js';
import { fitFor } from '../core/scouting.js';
import { refereeOf, refereeLabel, ENGINE_VERSION } from '../core/engine.js';
import { APP_VERSION, UPDATED } from '../version.js';
import * as M from '../core/manager.js';
import * as B from '../core/board.js';
import * as EV from '../core/events.js';
const { joinMargin } = M;
import { icon } from './icons.js';
import { crest } from './logo.js';
import { helpSheet } from './help.js';
import { badge } from './badge.js';
import { esc, surname, roundDate, ratingCls } from './util.js';
import { startMatch, renderMatch, matchAction, playerSheet, hlSettings } from './match.js';
import { seasonBlock } from './analysis.js';
import { renderPost } from './post.js';
import { viewFinance, mountFinance } from './finance.js';

export { absence };
export const S = { career: null, slot: 1, view: 'start', sheet: null, match: null, post: null, prefs: { theme: 'auto', speed: 'interactive', smartPause: 'key', highlights: 'key', hlSpeed: 'normal' }, ui: { squadTab: 'all', tf: { tab: 'market', pos: 'ALL', sort: 'ovr', maxAge: 40, maxPrice: 0 }, lg: { tab: 'table', div: null, round: null } }, newc: null, busy: false };
const $app = document.getElementById('app');
window.__S = S;

// ---------- helpers ----------
const club = () => C.userClub(S.career);
const P = id => S.career.world.players[id];
const divName = d => C.DIVISIONS[d];
const toastT = { t: 0 };
export function toast(msg) {
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div'); el.className = 'toast'; el.textContent = msg; document.body.appendChild(el);
  clearTimeout(toastT.t); toastT.t = setTimeout(() => el.remove(), 2600);
}
export async function autosave() {
  if (!S.career) return;
  try { await Save.saveSlot(S.slot, S.career); } catch (e) { console.warn('save failed', e); toast('Could not save: storage unavailable'); }
}
function applyTheme() {
  const t = S.prefs.theme;
  if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.dataset.theme = t;
}
const bar = (v, max = 100, low = 70) => `<div class="mbar"><i class="${v < low ? 'low' : ''}" style="width:${Math.max(4, Math.min(100, (v / max) * 100))}%"></i></div>`;
const posTag = p => `<span class="pos ${p.pos}">${p.pos}</span>`;
const formTo100 = f => Math.max(0, Math.min(100, (f - 5) / 3 * 100));

const HELP_FOR = { home: 'home', squad: 'squad', tactics: 'tactics', transfers: 'transfers', league: 'league', review: 'review', finance: 'finance' };
const helpBtn = t => `<button class="iconbtn" data-act="help" data-t="${t}" aria-label="Help">${icon('help')}</button>`;
function header({ title, back, right = '', help } = {}) {
  const left = back ? `<button class="iconbtn" data-act="${back}" aria-label="Back">${icon('back')}</button>` : `<button class="iconbtn" data-act="menu" aria-label="Menu">${icon('menu')}</button>`;
  const t = title ? esc(title) : 'BG27 <b>Club XI</b>';
  const h = help || HELP_FOR[S.view];
  return `<header class="top">${left}<h1>${t}</h1><div class="topr">${h ? helpBtn(h) : ''}${right}</div></header>`;
}
function nav() {
  const tabs = [['home', 'Home', 'home'], ['squad', 'Squad', 'squad'], ['tactics', 'Tactics', 'tactics'], ['transfers', 'Transfers', 'transfers'], ['league', 'League', 'league']];
  return `<nav class="nav"><div>${tabs.map(([v, l, i]) => `<button class="${S.view === v ? 'on' : ''}" data-act="go" data-v="${v}">${icon(i)}<span>${l}</span></button>`).join('')}</div></nav>`;
}

// ---------- render ----------
export function render() {
  const keepScroll = render._last === S.view ? window.scrollY : 0;
  let html = '';
  if (S.view === 'match') html = renderMatch(S);
  else if (S.view === 'post') html = renderPost(S);
  else if (!S.career || S.view === 'start') html = viewStart();
  else {
    const v = { home: viewHome, squad: viewSquad, tactics: viewTactics, transfers: viewTransfers, league: viewLeague, review: viewReview, finance: () => viewFinance(S, { header, nav }) }[S.view] || viewHome;
    html = v() + (S.view === 'review' ? '' : nav());
  }
  if (S.sheet) html += `<div class="scrim" data-act="closeSheet"><div class="sheet" data-stop="1"><div class="grab"></div>${sheetHtml()}</div></div>`;
  $app.innerHTML = html;
  if (S.view === 'match') renderMatch.mount?.(S);
  if (S.view === 'finance') mountFinance($app);
  if (render._last === S.view) window.scrollTo(0, keepScroll); else window.scrollTo(0, 0);
  render._last = S.view;
}

// ---------- version footer ----------
// The copy you are running against the copy on the server (version.json, never cached), so you can tell an old copy.
const fmtUpdated = iso => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
async function checkVersion() {
  try {
    const r = await fetch(`version.json?t=${Date.now()}`, { cache: 'no-store' });
    const live = r.ok ? await r.json() : null;
    S.live = live?.version ? (live.version === APP_VERSION ? { ok: true } : { ok: false, version: live.version, updated: live.updated }) : { offline: true };
  } catch { S.live = { offline: true }; }
  if (S.view === 'start' || S.sheet?.type === 'settings') render();
}
function versionFooter() {
  const L = S.live;
  const state = !L ? '<span class="muted">Checking for updates…</span>'
    : L.offline ? '<span class="muted">Offline: could not check for updates</span>'
    : L.ok ? `<span class="vok">${icon('check')} Up to date</span>`
    : `<button class="vnew" data-act="reloadApp">Update available: v${esc(L.version)}${L.updated ? ` (${fmtUpdated(L.updated)})` : ''}. Tap to reload</button>`;
  return `<div class="verfoot"><div>Version ${APP_VERSION} · Engine ${ENGINE_VERSION}</div><div>Updated ${fmtUpdated(UPDATED)}</div><div>${state}</div></div>`;
}

// ---------- start / new career ----------
function viewStart() {
  if (S.newc) return viewNewCareer();
  const slots = S.slotsMeta || [], used = slots.filter(s => s.meta);
  const last = used.slice().sort((a, b) => (b.meta.savedAt || 0) - (a.meta.savedAt || 0))[0];
  const item = (act, ic, t, sub, extra = '', cls = '') => `<button class="mi ${cls}" data-act="${act}"${extra}>${icon(ic)}<div class="grow"><div class="t">${t}</div><div class="s">${sub}</div></div>${icon('chev')}</button>`;
  return `<main class="full start"><div class="stripes" aria-hidden="true"></div>
  <div class="hero">${crest(184)}<div class="tagline">Your club. Your decisions.</div><div class="rule"></div></div>
  <div class="menu">
  ${last ? item('loadSlot', 'play', 'Continue career', `${esc(last.meta.club)} · Season ${last.meta.season}${last.meta.sacked ? ' · Sacked' : ''}`, ` data-slot="${last.slot}"`, 'primary') : ''}
  ${item('newMenu', 'plus', 'New career', 'Start in League Two and climb', '', last ? '' : 'primary')}
  ${used.length ? item('sheet', 'folder', 'Saved careers', `${used.length} of ${slots.length} slots used`, ' data-s="saves"') : item('sheet', 'upload', 'Import save', 'Bring in a career from a file', ' data-s="import"')}
  ${item('help', 'help', 'How to play', 'Getting started, a tour of each screen and tips', ' data-t="overview"')}
  ${item('sheet', 'gear', 'Settings', 'Theme, match speed, Smart Pause', ' data-s="settings"')}
  </div>
  <p class="note center">Saves are stored on this device (${Save.storageMode() === 'idb' ? 'IndexedDB' : Save.storageMode() === 'local' ? 'local storage' : 'memory only: export to keep your career'}). Export regularly to keep a backup.</p>${versionFooter()}</main>`;
}

// ---------- opposition scouting report ----------
const STYLE_TXT = {
  mentality: { Defensive: 'sit deep and keep men behind the ball', Balanced: 'keep a balance between attack and defence', Attacking: 'commit players forward' },
  style: { Balanced: 'mix their game', Possession: 'build patiently and keep the ball', 'Tiki-taka': 'move the ball quickly in short triangles', Gegenpressing: 'swarm the ball the moment they lose it', 'Counter-attacking': 'sit compact and break quickly', Direct: 'go long early and fight for second balls', 'Wing play': 'get the ball wide and cross', 'Low block': 'defend deep and narrow and wait for you' },
  press: { Low: 'drop off rather than press', Medium: 'press in spells', High: 'press high up the pitch' },
  width: { Narrow: 'stay narrow and crowd the middle', Balanced: 'use the whole pitch', Wide: 'stretch the play wide' },
};
const ATYPE_TXT = { buildup: 'patient build-up', direct: 'long balls', counter: 'counter-attacks', press: 'winning the ball high', setpiece: 'set pieces' };
function oppRecent(c, id) {
  const d = C.clubById(c, id).division, out = [];
  for (let r = 0; r < c.round && r < C.LEAGUE_ROUNDS; r++) {
    const f = c.fixtures[d][r]?.find(x => x.h === id || x.a === id); if (!f || f.hg == null) continue;
    const home = f.h === id, gf = home ? f.hg : f.ag, ga = home ? f.ag : f.hg;
    out.push({ r, home, gf, ga, opp: home ? f.a : f.h, res: gf > ga ? 'W' : gf < ga ? 'L' : 'D' });
  }
  return out;
}
function sheetOpp(c) {
  const fx = C.userFixture(c); if (!fx) return '<h3>Scouting report</h3><p>No match coming up.</p>';
  const cl = club(), os = C.opponentSetup(c, fx), opp = os.club, oppHome = fx.h === opp.id && !fx.neutral;
  const oSq = C.squad(c, opp.id), oR = lineupRatings(oSq, os.xi, os.tactics.formation, oppHome);
  const myR = teamRating(c, cl.id, c.lineup.xi, c.tactics.formation, !oppHome && !fx.neutral);
  const ot = C.divTable(c, opp.division), pos = ot.findIndex(r => r.id === opp.id) + 1, row = ot[pos - 1];
  const rec = oppRecent(c, opp.id), last5 = rec.slice(-5), home = rec.filter(x => x.home), away = rec.filter(x => !x.home);
  const pts = l => l.reduce((t, x) => t + (x.res === 'W' ? 3 : x.res === 'D' ? 1 : 0), 0);
  const ppg = l => (l.length ? (pts(l) / l.length).toFixed(1) : '–');
  const xi = os.xi.map(P).filter(Boolean), t = os.tactics;
  const proj = projectXg(oR, t, myR, c.tactics), threat = Object.entries(proj.byType).sort((a, b) => b[1] - a[1]);
  const totX = threat.reduce((s, [, v]) => s + v, 0) || 1;
  // Key players
  const scorer = [...oSq].filter(p => p.goals > 0).sort((a, b) => b.goals - a.goals || b.assists - a.assists)[0];
  const creator = [...oSq].filter(p => p.assists > 0).sort((a, b) => b.assists - a.assists || b.goals - a.goals)[0];
  const inForm = [...xi].filter(p => p.apps >= 3).sort((a, b) => b.form - a.form)[0];
  const best = [...xi].sort((a, b) => b.ovr - a.ovr).slice(0, 3);
  const keyRows = [];
  const addKey = (p, why) => { if (p && !keyRows.some(k => k.p.id === p.id)) keyRows.push({ p, why }); else if (p) keyRows.find(k => k.p.id === p.id).why += ` · ${why}`; };
  best.forEach((p, i) => addKey(p, i === 0 ? 'Best player' : 'Top rated'));
  addKey(scorer, scorer ? `Top scorer: ${scorer.goals} goal${scorer.goals > 1 ? 's' : ''}` : '');
  addKey(creator, creator ? `${creator.assists} assist${creator.assists > 1 ? 's' : ''}` : '');
  addKey(inForm, inForm ? `In form: ${inForm.form.toFixed(1)} average` : '');
  // Strengths and weaknesses (against your side as picked)
  const lines = [['Attack', oR.att, myR.att], ['Midfield', oR.mid, myR.mid], ['Defence', oR.def, myR.def], ['Goalkeeper', oR.gk, myR.gk]];
  const str = [], weak = [];
  for (const [n, o, m] of lines) { if (o - m >= 3) str.push(`${n} stronger than yours (${o.toFixed(0)} v ${m.toFixed(0)})`); else if (m - o >= 3) weak.push(`${n} weaker than yours (${o.toFixed(0)} v ${m.toFixed(0)})`); }
  if (oR.atkPace >= 68) str.push(`Quick forwards (pace ${oR.atkPace.toFixed(0)}): dangerous on the break`);
  if (oR.passing >= 66) str.push(`Good on the ball (passing ${oR.passing.toFixed(0)}): hard to press`);
  if (oR.defPace < 60) weak.push(`Slow defenders (pace ${oR.defPace.toFixed(0)}): balls in behind and counters can hurt them`);
  else if (oR.defPace >= 70) str.push(`Quick defenders (pace ${oR.defPace.toFixed(0)}): hard to get in behind`);
  if (oR.passing < 58) weak.push(`Poor on the ball (passing ${oR.passing.toFixed(0)}): a high press should force errors`);
  if (oR.stamina < 60) weak.push(`Low stamina (${oR.stamina.toFixed(0)}): they may tire late on`);
  if (row && row.p >= 3 && row.ga / row.p >= 1.7) weak.push(`Leaky: ${row.ga} conceded in ${row.p} games`);
  if (row && row.p >= 3 && row.gf / row.p >= 1.8) str.push(`Free-scoring: ${row.gf} goals in ${row.p} games`);
  // Personalities in their likely XI (Phase 4 traits).
  const withT = k => xi.filter(p => traitsOf(p).includes(k));
  const hot = withT('hothead').filter(p => ['CB', 'FB', 'DM', 'WB'].includes(p.pos)), fr = withT('erratic'), lead = withT('leader'), clutch = withT('clutch');
  if (hot.length) weak.push(`${hot.map(p => p.name).join(', ')} ${hot.length > 1 ? 'are' : 'is'} hot-headed: run at ${hot.length > 1 ? 'them' : 'him'} to draw fouls and cards`);
  if (fr.length) weak.push(`${fr.map(p => p.name).join(', ')}: erratic, can go missing`);
  if (lead.length) str.push(`${lead.map(p => p.name).join(', ')}: ${lead.length > 1 ? 'leaders' : 'a leader'}, so they rarely fold after conceding`);
  if (clutch.length) str.push(`${clutch.map(p => p.name).join(', ')}: at ${clutch.length > 1 ? 'their' : 'his'} best late in close games`);
  const A2 = assess(myR, c.tactics, oR, t);
  const meet = (c.results || []).filter(r => r.season === c.season && r.opp === opp.id);
  const resChip = x => `<span class="${x}">${x}</span>`;
  return `<div class="opphead">${badge(opp, 54)}<div class="grow"><h3 style="margin:0">${esc(opp.name)}</h3><div class="sm muted">${C.DIVISIONS[opp.division]} · ${row && row.p ? `${C.ordinal(pos)} · ${row.pts} pts from ${row.p}` : 'Pre-season'} · ${fx.neutral ? 'Neutral venue' : oppHome ? 'At their ground' : 'At your ground'}</div></div><span class="rating num">${ovrOf(oR)}</span></div>
  <div class="h3">Form</div>
  <div class="form sm">${last5.length ? last5.map(x => resChip(x.res)).join('') : '<span class="D">–</span>'.repeat(5)}</div>
  ${last5.length ? `<div class="list wrap">${last5.slice().reverse().map(x => `<div class="li"><span class="pos">${x.res}</span><div class="grow"><div class="t">${x.gf}–${x.ga} ${x.home ? 'vs' : 'at'} ${esc(C.clubById(c, x.opp).name)}</div></div><span class="sm muted">MD ${x.r + 1}</span></div>`).join('')}</div>` : ''}
  ${rec.length ? `<div class="kv" style="margin-top:10px"><div><span>Goals</span><b>${row.gf}–${row.ga}</b></div><div><span>Home</span><b>${ppg(home)}</b><span>pts a game</span></div><div><span>Away</span><b>${ppg(away)}</b><span>pts a game</span></div></div>` : ''}
  ${meet.length ? `<p class="note">Earlier this season: ${meet.map(m => `${m.gf}–${m.ga} ${m.home ? 'at home' : 'away'} (${m.r})`).join(', ')}.</p>` : ''}
  <div class="h3">How they play</div>
  <div class="card stack"><div><b>${formationLabel(t.formation)}</b> · ${t.mentality} · ${t.style} · ${t.press} press · ${t.width} width</div>
  <div class="sm">They ${STYLE_TXT.mentality[t.mentality]}, ${STYLE_TXT.style[t.style]}, ${STYLE_TXT.press[t.press]} and ${STYLE_TXT.width[t.width]}.</div>
  <div class="sm">Against your current setup, most of their chances should come from <b>${ATYPE_TXT[threat[0][0]]}</b> (${Math.round(threat[0][1] / totX * 100)}%), then ${ATYPE_TXT[threat[1][0]]} (${Math.round(threat[1][1] / totX * 100)}%). Expected xG: ${proj.xg.toFixed(2)}.</div></div>
  <p class="note">Referee: ${refereeLabel(refereeOf(C.fixtureSeed(c, fx)))}.${refereeOf(C.fixtureSeed(c, fx)) >= 1.12 ? ' Booked defenders will be at risk.' : ''}</p>
  <div class="h3">Key players</div>
  <div class="list wrap">${keyRows.map(({ p, why }) => `<button class="li" data-act="player" data-id="${p.id}"><span class="pos">${p.pos}</span><div class="grow"><div class="t">${esc(p.name)}</div><div class="s">${esc(why)} · age ${p.age}</div></div><span class="ovr num">${p.ovr}</span></button>`).join('')}</div>
  <div class="h3">Strengths</div>
  <div class="card stack">${str.map(x => `<div class="row" style="align-items:flex-start"><span class="red">${icon('arrowUp')}</span><span class="sm">${esc(x)}</span></div>`).join('') || '<span class="sm muted">Nothing stands out.</span>'}</div>
  <div class="h3">Weaknesses</div>
  <div class="card stack">${weak.map(x => `<div class="row" style="align-items:flex-start"><span>${icon('arrowDown')}</span><span class="sm">${esc(x)}</span></div>`).join('') || '<span class="sm muted">No obvious weak spots.</span>'}</div>
  <div class="h3">Your tactics against them</div>
  <div class="card stack">${A2.pros.map(x => `<div class="row" style="align-items:flex-start">${icon('check')}<span class="sm">${esc(x)}</span></div>`).join('')}${A2.cons.map(x => `<div class="row" style="align-items:flex-start"><span class="red">${icon('x')}</span><span class="sm">${esc(x)}</span></div>`).join('') || ''}</div>
  <div class="h3">Expected line-up</div>
  <div class="list">${xi.map((p, i) => `<button class="li" data-act="player" data-id="${p.id}"><span class="pos">${FORMATIONS[t.formation][os.xi.indexOf(p.id)]?.[0] || p.pos}</span><div class="grow"><div class="t">${esc(p.name)}</div><div class="s">Age ${p.age} · ${p.goals} goals · form ${p.form.toFixed(1)}</div></div><span class="ovr num">${p.ovr}</span></button>`).join('')}</div>
  <p class="note">Their line-up and tactics are what they will pick against your current team and tactics; change yours and they may adapt. Lines compare with your side as currently picked.</p>
  <button class="btn" style="margin-top:12px" data-act="go" data-v="tactics">Set your tactics</button>`;
}

function sheetSaves() {
  const slots = S.slotsMeta || [];
  return `<h3>Saved careers</h3><div class="list">${slots.map(s => s.meta ? `<div class="li">${badge({ name: s.meta.club, badge: s.meta.badge }, 34, { user: true })}<div class="grow"><div class="t">${esc(s.meta.club)}</div><div class="s">${esc(s.meta.manager)} · Season ${s.meta.season} · ${divName(s.meta.division)}${s.meta.sacked ? ' · Sacked' : ''}</div></div>
      <button class="btn sm" data-act="loadSlot" data-slot="${s.slot}">Play</button><button class="iconbtn" aria-label="Delete save" data-act="askDelete" data-slot="${s.slot}">${icon('trash')}</button></div>`
    : `<button class="li" data-act="newCareer" data-slot="${s.slot}"><span class="pos">${s.slot}</span><div class="grow"><div class="t">Empty slot</div><div class="s">Start a new career</div></div>${icon('chev')}</button>`).join('')}</div>
  <button class="btn ghost" style="margin-top:14px" data-act="sheet" data-s="import">${icon('upload')} Import save</button>`;
}

function sheetNewSlot() {
  const slots = S.slotsMeta || [];
  return `<h3>New career</h3><p class="note" style="margin-top:0">All slots are in use. Pick one to replace. The old career is only overwritten once you start the new one.</p><div class="list">${slots.map(s => `<button class="li" data-act="newCareer" data-slot="${s.slot}"><span class="pos">${s.slot}</span><div class="grow"><div class="t">${esc(s.meta.club)}</div><div class="s">${esc(s.meta.manager)} · Season ${s.meta.season} · ${divName(s.meta.division)}</div></div><span class="sm red">Replace</span></button>`).join('')}</div>`;
}

function viewNewCareer() {
  const n = S.newc, w = n.world;
  const clubs = w.clubs.filter(c => c.division === C.START_DIV).map(c => ({ c, s: avgTop(w, c) })).sort((a, b) => b.s - a.s);
  return `${header({ title: 'New career', back: 'cancelNew', help: 'newCareer' })}<main class="full">
  <label class="field"><span>Manager name</span><input id="mgr" value="${esc(n.manager)}" maxlength="24" autocomplete="off"></label>
  ${n.seedOpen ? `<label class="field"><span>World seed</span><div class="row"><input id="seed" value="${esc(n.seed)}" maxlength="24" autocomplete="off"><button class="btn ghost sm" data-act="reseed">New</button><button class="btn ghost sm" data-act="applySeed">Apply</button></div></label>
  <p class="note">The same seed always builds the same football world. Share it to play the same world as a friend.</p>` : '<button class="linkbtn sm muted" data-act="seedToggle">Advanced: world seed</button>'}
  <div class="h2">Choose your ${C.DIVISIONS[C.START_DIV]} club</div>
  <p class="note" style="margin-top:-4px">Every manager starts in ${C.DIVISIONS[C.START_DIV]}. Win promotion, or earn a job offer from a bigger club, to climb.</p>
  <div class="list" style="margin-top:8px">${clubs.map(({ c, s }, i) => `<button class="li" data-act="ncPick" data-id="${c.id}">${badge(c, 30, { user: n.club === c.id })}<div class="grow"><div class="t">${esc(c.name)}</div><div class="s">${i < 3 ? 'Favourites' : i < 8 ? 'Contenders' : i < 14 ? 'Mid-table' : 'Underdogs'} · ${fmtMoney(c.budget)} budget</div></div><span class="ovr num">${s.toFixed(0)}</span>${n.club === c.id ? `<span class="red">${icon('check')}</span>` : ''}</button>`).join('')}</div>
  <div style="position:sticky;bottom:calc(16px + var(--safe-b));margin-top:16px"><button class="btn" data-act="startCareer" ${n.club ? '' : 'disabled'}>${icon('play')} Start career</button></div></main>`;
}
function avgTop(w, c) { const ps = c.squad.map(id => w.players[id]).sort((a, b) => b.ovr - a.ovr).slice(0, 14); return ps.reduce((t, p) => t + p.ovr, 0) / ps.length; }

// ---------- home ----------
function teamRating(c, id, xi, formation, home) {
  const sq = C.squad(c, id);
  return lineupRatings(sq, xi, formation, home, id === c.userClubId ? c.tactics.runs : null);
}
const ovrOf = R => Math.round(R.att * 0.32 + R.mid * 0.3 + R.def * 0.3 + R.gk * 0.08);

function viewHome() {
  const c = S.career, cl = club(), d = cl.division, tbl = C.divTable(c, d), pos = tbl.findIndex(r => r.id === cl.id) + 1;
  const last5 = c.results.slice(-5).map(r => r.r);
  const fx = C.userFixture(c);
  const sq = C.squad(c), avail = sq.filter(available);
  const fit = avail.reduce((t, p) => t + p.fitness, 0) / Math.max(1, avail.length), mor = sq.reduce((t, p) => t + p.morale, 0) / sq.length;
  let nextCard = '', playBtn = '';
  if (c.sacked) {
    nextCard = `<div class="card next"><div class="h2" style="margin-top:0">Sacked</div><p>The board has ended your time at ${esc(cl.name)}. Your record: ${c.stats.w}W ${c.stats.d}D ${c.stats.l}L across ${c.stats.played} matches. Reputation: ${esc(C.repTier(c.rep ?? 40))} (${(c.rep ?? 40).toFixed(0)}).</p><p class="sm muted" style="margin:6px 0 0">Choose a new club below to carry on, or retire this career.</p></div>${offersBlock(c)}`;
    playBtn = `<button class="btn dark" data-act="toStart">Retire: back to careers</button>`;
  } else if (c.round >= C.SEASON_END) {
    const champ = c.history.length;
    nextCard = seasonCard(c, tbl, pos);
    playBtn = `<button class="btn" data-act="endSeason">${icon('trophy')} Season review</button>`;
    void champ;
  } else if (fx) {
    const oppId = fx.h === cl.id ? fx.a : fx.h, opp = C.clubById(c, oppId), home = fx.h === cl.id;
    C.ensureLineup(c);
    const myR = teamRating(c, cl.id, c.lineup.xi, c.tactics.formation, home && !fx.neutral);
    const os = C.opponentSetup(c, fx), oR = lineupRatings(C.squad(c, oppId), os.xi, os.tactics.formation, !home && !fx.neutral);
    const px = projectXg(myR, c.tactics, oR, os.tactics).xg, ox = projectXg(oR, os.tactics, myR, c.tactics).xg, pr = outcomeProbs(px, ox);
    nextCard = `<div class="card next"><div class="row">${icon('calendar')}<div><div style="font-weight:700;font-size:18px">${fx.kind === 'league' ? 'Next Match' : esc(fx.kind)}</div><div class="sm muted">${roundDate(c.season, c.round)} · ${fx.neutral ? 'Neutral venue' : home ? 'Home' : 'Away'} · ${fx.kind === 'league' ? `Matchday ${c.round + 1}` : 'One match, winner takes all'}</div></div></div>
      <div class="vs"><div class="team">${badge(cl, 50, { user: true })}<span>${esc(cl.name)}</span><span class="rating num">${ovrOf(myR)}</span></div><div class="muted sm">vs</div>
      <button class="team oppbtn" data-act="sheet" data-s="opp" aria-label="Scouting report on ${esc(opp.name)}">${badge(opp, 50)}<span>${esc(opp.name)}</span><span class="rating num">${ovrOf(oR)}</span><span class="scoutlink">Scout them ›</span></button></div>
      <div class="prob" aria-label="Win draw loss chance"><i style="width:${pr.w * 100}%;background:var(--red)"></i><i style="width:${pr.d * 100}%;background:var(--ink2)"></i><i style="width:${pr.l * 100}%;background:var(--ink)"></i></div>
      <div class="row between sm muted" style="margin-top:6px"><span>Win ${(pr.w * 100).toFixed(0)}%</span><span>Draw ${(pr.d * 100).toFixed(0)}%</span><span>Loss ${(pr.l * 100).toFixed(0)}%</span></div></div>`;
    playBtn = `<button class="btn" data-act="playMenu" ${S.busy ? 'disabled' : ''}>${icon('play')} Play Match</button>`;
  } else {
    const label = c.round >= C.LEAGUE_ROUNDS ? (c.round === C.PLAYOFF_SEMI ? 'Play-off semi-finals' : 'Play-off finals') : 'No fixture';
    nextCard = `<div class="card next"><div class="row">${icon('calendar')}<div><div style="font-weight:700;font-size:18px">${label}</div><div class="sm muted">Your season is over. Other play-off matches will be simulated.</div></div></div></div>`;
    playBtn = `<button class="btn dark" data-act="advance">${icon('ff')} Continue</button>`;
  }
  const t = c.training;
  const news = c.news.slice(0, 5);
  return `${header({ right: `<button class="iconbtn" data-act="go" data-v="finance" aria-label="Finance">${icon('wallet')}</button>` })}<main>
  <div class="wide2"><div>
  <div class="clubhead">${badge(cl, 64, { user: true })}<div class="grow" style="flex:1"><div class="name">${esc(cl.name)}</div><div class="sub">${divName(d)} · ${tbl[0].p ? C.ordinal(pos) : 'Pre-season'}</div></div><span class="pill">S${c.season}</span></div>
  <div class="form">${last5.length ? last5.map(r => `<span class="${r}">${r}</span>`).join('') : '<span class="D">–</span>'.repeat(5)}</div>
  ${nextCard}
  <div class="trio"><div>${icon('trophy')}<b>${tbl[0].p ? C.ordinal(pos) : '–'}</b><span>League</span></div><div>${icon('target')}<b>${objShort(c.board.objective)}</b><span>Objective</span></div><button data-act="sheet" data-s="board" aria-label="The board">${icon('heart')}<b class="${!c.sacked && c.board.confidence < C.sackLine(c.rep ?? 40) + B.ULT_MARGIN ? 'red' : ''}">${c.board.confidence.toFixed(0)}%</b><span>Board ›</span></button></div>
  ${ultimatumBanner(c)}
  ${eventCard(c)}
  ${playBtn}
  ${!c.sacked && c.offers?.list?.length ? offersBlock(c) : ''}
  </div><div>
  <div class="h2">Club</div>
  <div class="grid2">
    <div class="card"><div class="sm muted">Squad fitness</div><div style="font-size:24px;font-weight:700">${fit.toFixed(0)}%</div><div class="bar"><i class="${fit < 80 ? 'r' : ''}" style="width:${fit}%"></i></div></div>
    <div class="card"><div class="sm muted">Morale</div><div style="font-size:24px;font-weight:700">${mor.toFixed(0)}%</div><div class="bar"><i style="width:${mor}%"></i></div></div>
    <button class="card" style="text-align:left" data-act="go" data-v="transfers"><div class="sm muted">Transfer budget</div><div style="font-size:24px;font-weight:700">${fmtMoney(cl.budget)}</div><div class="sm ${WINDOW(c.round) ? 'red' : 'muted'}">${WINDOW(c.round) ? 'Window open' : 'Window closed'}</div></button>
    <button class="card" style="text-align:left" data-act="sheet" data-s="training"><div class="sm muted">Training</div><div style="font-size:20px;font-weight:700">${esc(t.focus)}</div><div class="sm muted">${esc(t.intensity)} intensity</div></button>
  </div>
  <div class="h2">News <small>${c.news.length ? '' : 'Quiet week'}</small></div>
  <div class="list news">${news.map(n => `<div class="li ${n.kind}"><span class="dotk"></span><div class="grow sm" style="font-size:15px">${esc(n.text)}</div></div>`).join('') || '<div class="empty">No news yet.</div>'}</div>
  </div></div></main>`;
}
const objShort = o => ({ 'Challenge for the title': 'Title', 'Win promotion': 'Promotion', 'Reach the play-offs': 'Top 6', 'Finish in the top six': 'Top 6', 'Finish in the top half': 'Top half', 'Avoid relegation': 'Survive' }[o.label] || `Top ${o.target}`);

function seasonCard(c, tbl, pos) {
  const d = club().division;
  const po = c.playoffs[d];
  const pw = po && C.playoffWinner(po.final);
  const promoted = d > 0 && (pos <= 2 || pw === c.userClubId), relegated = d < 3 && pos >= 18;
  const met = pos <= c.board.objective.target || promoted;
  return `<div class="card next"><div style="font-weight:700;font-size:20px">Season ${c.season} complete</div>
  <p style="margin:8px 0 0">${esc(club().name)} finished <b>${C.ordinal(pos)}</b> in the ${divName(d)} with ${tbl[pos - 1].pts} points.
  ${promoted ? '<b class="red">Promoted!</b>' : relegated ? '<b class="red">Relegated.</b>' : ''} Objective (${esc(c.board.objective.label.toLowerCase())}): <b>${met ? 'achieved' : 'missed'}</b>.</p>
  ${pw ? `<p class="sm muted" style="margin:6px 0 0">Play-off winner: ${esc(C.clubById(c, pw).name)}</p>` : ''}
  ${c.cup?.winner ? `<p class="sm muted" style="margin:6px 0 0">${C.CUP_NAME}: ${c.cup.winner === c.userClubId ? '<b class="red">Winners!</b>' : `${esc(C.cupFinish(c.cup, c.userClubId) || '')} · won by ${esc(C.clubById(c, c.cup.winner).name)}`}</p>` : ''}</div>`;
}

// ---------- board, reputation and jobs ----------
const facilityFor = cl => ['training', 'academy', 'medical', 'scouting'].filter(k => IF.level(cl, k) < 5 && !IF.building(cl, k)).map(k => ({ k, cost: IF.upgradeCost(cl, k) })).sort((a, b) => a.cost - b.cost)[0] || null;
const reqCtx = c => { const cl = club(); return { rep: c.rep ?? 40, balance: cl.balance, facility: facilityFor(cl) }; };
const repBar = r => `<div class="bar"><i style="width:${Math.max(3, r)}%"></i></div>`;
function offerCard(c, o) {
  const cl = C.clubById(c, o.id), rank = C.strengthRank(c, o.id);
  return `<button class="li" data-act="sheet" data-s="job" data-id="${o.id}">${badge(cl, 38)}<div class="grow"><div class="t">${esc(cl.name)}</div><div class="s">${divName(cl.division)} · squad ${C.ordinal(rank)} strongest · ${esc(o.reason || 'looking for a manager')}</div></div>${icon('chev')}</button>`;
}
function offersBlock(c) {
  const o = c.offers;
  if (!o?.list?.length) return '';
  return `<div class="h2">${o.sacked ? 'Job offers' : 'Clubs want you'} <small>${o.sacked ? 'Pick your next club' : 'Decide before your first match'}</small></div><div class="list">${o.list.map(x => offerCard(c, x)).join('')}</div>`;
}
// Club events (events.js): the waiting decision, with its choices and what each does.
function eventCard(c) {
  const ev = !c.sacked && EV.pendingEvent(c);
  if (!ev) return EV.eventState(c).log.length ? `<button class="linkbtn sm muted" data-act="sheet" data-s="events">Club events this season ›</button>` : '';
  const left = Math.max(0, ev.due - (c.season * 50 + c.round)), def = ev.options.find(o => o.k === EV.EVENTS[ev.key]?.def);
  return `<div class="card evcard"><div class="sm muted">${esc(ev.group)} · decide ${left <= 1 ? 'before the next match' : `within ${left} matches`}</div>
    <div style="font-weight:700;font-size:18px;margin-top:4px">${esc(ev.title)}</div><p style="margin:6px 0 0">${esc(ev.text)}</p>${ev.imposed ? `<p class="sm" style="margin:6px 0 0"><b>Done:</b> ${esc(ev.imposed)}</p>` : ''}
    <div class="list" style="margin-top:10px">${ev.options.map(o => `<button class="opt" data-act="evChoose" data-k="${o.k}"><span class="grow"><b>${esc(o.label)}</b><br><span class="sm muted">${esc(o.note || '')}</span></span></button>`).join('')}</div>
    ${def ? `<p class="sm muted" style="margin:8px 0 0">If you do not decide, your assistant will choose: ${esc(def.label.toLowerCase())}.</p>` : ''}
    <button class="linkbtn sm muted" data-act="sheet" data-s="events">Club events this season ›</button></div>`;
}
function sheetEvents(c) {
  const st = EV.eventState(c), log = EV.seasonEvents(c), prom = st.promises.filter(p => !p.done);
  return `<h3>Club events</h3><p class="note" style="margin-top:0">Decisions this season, newest last. Unanswered events are decided by your assistant, who takes the cautious choice.</p>
  ${prom.length ? `<div class="h2">Promises</div><div class="list">${prom.map(p => { const pl = c.world.players[p.pid]; return `<div class="li"><div class="grow"><div class="t">${esc(pl?.name || '?')}</div><div class="s">${p.got} of ${p.need} starts so far, ${p.of - p.seen} league matches left</div></div></div>`; }).join('')}</div>` : ''}
  <div class="list">${log.map(e => `<div class="li"><div class="grow"><div class="t">${esc(e.title)}</div><div class="s">${e.auto ? 'Assistant: ' : ''}${esc(e.choice)}${e.text ? ` · ${esc(e.text)}` : ''}</div></div></div>`).join('') || '<div class="empty">No club events yet this season.</div>'}</div>`;
}
function ultimatumBanner(c) {
  const u = c.board.ultimatum;
  if (!u || u.season !== c.season || u.done || c.sacked) return '';
  const left = u.matches - u.played;
  return `<button class="card ult" data-act="sheet" data-s="board"><div class="row between"><b>Board ultimatum</b><span class="sm">${left} match${left === 1 ? '' : 'es'} left</span></div><div class="sm" style="margin-top:4px">${u.pts} of ${u.need} points needed from ${u.matches} league matches.</div><div class="bar"><i style="width:${Math.min(100, u.pts / u.need * 100)}%"></i></div></button>`;
}
function sheetBoard(c) {
  const b = c.board, rep = c.rep ?? 40, line = C.sackLine(rep), ult = line + B.ULT_MARGIN, x = reqCtx(c), cl = club();
  const drv = B.driverList(c), last = B.driverList(c, c.season - 1);
  const rv = (b.reviews || []).filter(r => r.season === c.season).at(-1);
  const u = b.ultimatum?.season === c.season ? b.ultimatum : null;
  const reqs = Object.entries(B.REQUESTS).map(([k, R]) => {
    const st = B.requestState(c, k, x), off = B.requestOffer(k, cl, x.facility);
    const what = k === 'budget' ? `+${fmtMoney(off.amount)} transfer budget` : k === 'wages' ? `+${fmtMoney(off.amount)}/wk wage limit` : k === 'facility' ? (off ? `${IF.FAC[off.k].label} upgrade (worth ${fmtMoney(off.cost)})` : 'Facilities maxed') : '+8 confidence, −3 reputation';
    return `<button class="opt" data-act="boardReq" data-k="${k}" ${st.block ? 'disabled' : ''}><div class="grow"><div>${R.label}</div><div class="sm muted" style="font-weight:400">${esc(st.block || what)}</div></div><span class="val ${st.mood === 'Unlikely' ? 'red' : ''}">${st.block ? '' : k === 'patience' ? 'Granted' : st.mood}</span></button>`;
  }).join('');
  return `<h3 class="hrow">The board<button class="iconbtn hq" data-act="help" data-t="board" aria-label="Help">${icon('help')}</button></h3>
  <div class="kv"><div><span>Confidence</span><b class="${b.confidence < ult ? 'red' : ''}">${Math.round(b.confidence)}%</b></div><div><span>Ultimatum below</span><b>${Math.round(ult)}%</b></div><div><span>Objective</span><b>${esc(objShort(b.objective))}</b></div></div>
  <div class="bar" style="margin-top:10px"><i class="${b.confidence < ult ? 'r' : ''}" style="width:${b.confidence}%"></i></div>
  ${u && !u.done ? `<p class="note"><b>Ultimatum:</b> ${u.pts} of ${u.need} points from ${u.matches} league matches, ${u.matches - u.played} left. Fall short and you are sacked.</p>` : u?.done === 'passed' ? '<p class="note">You met this season\'s ultimatum. Another collapse in results and the board will act without warning.</p>' : ''}
  ${rv ? `<div class="h2">Latest review <small>after matchday ${rv.round + 1}</small></div><div class="card"><b>${esc(rv.status)}</b><ul class="rv-lines">${rv.lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul></div>` : ''}
  <div class="h2">What moved confidence <small>this season</small></div>
  <div class="list">${drv.map(d => `<div class="li"><div class="grow t">${esc(d.label)}</div><b class="num ${d.v < 0 ? 'red' : ''}">${d.v > 0 ? '+' : '−'}${Math.abs(d.v).toFixed(0)}</b></div>`).join('') || '<div class="li"><div class="grow sm muted">Nothing yet this season.</div></div>'}</div>
  ${last.length ? `<p class="note">Last season: ${last.slice(0, 4).map(d => `${esc(d.label.toLowerCase())} ${d.v > 0 ? '+' : '−'}${Math.abs(d.v).toFixed(0)}`).join(', ')}.</p>` : ''}
  <div class="h2">Requests</div><div class="list">${reqs}</div>
  <p class="note">The board weighs its confidence, your reputation, recent results and the bank balance. Each request can be made once a season; a refusal annoys them and closes the door for a few rounds.</p>
  <div class="h2">Your reputation</div>
  <div class="card"><div class="row between"><b>${esc(C.repTier(rep))}</b><span class="num" style="font-weight:700">${rep.toFixed(0)}/100</span></div>${repBar(rep)}
  <p class="sm muted" style="margin:8px 0 0">Reputation decides which clubs offer you jobs, how patient boards are (sacking line ${Math.round(line)}%), and how good a player you can sign: up to ${M.joinMargin(rep).toFixed(0)} OVR above your best man.</p>
  ${(c.repLog || []).length ? `<p class="sm muted" style="margin:6px 0 0">${(c.repLog || []).slice(-4).map(r => `S${r.season} ${r.reason === 'sacked' ? 'sacked' : 'season'}: ${r.after - r.before >= 0 ? '+' : '−'}${Math.abs(r.after - r.before).toFixed(1)}`).join(' · ')}</p>` : ''}</div>
  ${(c.spells || []).length > 1 ? `<div class="h2">Clubs managed</div><div class="list">${c.spells.map(sp => `<div class="li"><div class="grow"><div class="t">${esc(sp.name)}</div><div class="s">From S${sp.season}${sp.round ? ` matchday ${sp.round + 1}` : ''}${sp.endSeason ? ` to S${sp.endSeason}` : ' · current'}</div></div></div>`).join('')}</div>` : ''}`;
}
function sheetJob(c, id) {
  const o = c.offers?.list.find(x => x.id === id);
  if (!o) return '<h3>Offer withdrawn</h3><p class="note">This offer is no longer open.</p>';
  const cl = C.clubById(c, id), rank = C.strengthRank(c, id), t = C.divTable(c, cl.division), pos = t.findIndex(r => r.id === id) + 1;
  const sq = C.squad(c, id), avg = sq.slice().sort((a, b) => b.ovr - a.ovr).slice(0, 14).reduce((s, p) => s + p.ovr, 0) / Math.min(14, sq.length);
  const cur = club();
  return `<h3>${esc(cl.name)}</h3>
  <p class="note" style="margin-top:0">${divName(cl.division)} · ${esc(o.reason || '')}.</p>
  <div class="kv"><div><span>Squad strength</span><b>${C.ordinal(rank)} of 20</b></div><div><span>Top-14 average</span><b>${avg.toFixed(1)}</b></div><div><span>${c.round > 0 && c.round < C.LEAGUE_ROUNDS ? 'Position now' : 'Division'}</span><b>${c.round > 0 && c.round < C.LEAGUE_ROUNDS ? C.ordinal(pos) : divName(cl.division)}</b></div><div><span>Transfer budget</span><b>${fmtMoney(cl.budget)}</b></div><div><span>Balance</span><b class="${cl.balance < 0 ? 'red' : ''}">${fmtMoney(cl.balance)}</b></div><div><span>Facilities</span><b>T${cl.facilities.training} · A${cl.facilities.academy} · M${cl.facilities.medical || 1}</b></div></div>
  <p class="note">${c.sacked ? '' : `You would leave ${esc(cur.name)}. `}Open negotiations end, your academy prospects stay behind, and the new board sets its own objective. Your record, trophies and reputation come with you.</p>
  <button class="btn" data-act="takeJob" data-id="${id}">Become manager of ${esc(cl.name)}</button>`;
}

// ---------- season review ----------
const hasReview = (c, season) => (c.reviews || []).some(r => r.season === season);
const signed = (v, f = x => x) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${f(Math.abs(v))}`;
const OUTCOME = rv => rv.champion ? (rv.division === 0 ? 'Champions' : 'Champions · Promoted') : rv.promoted ? (rv.playoff?.final?.won ? 'Promoted via the play-offs' : 'Promoted') : rv.relegated ? 'Relegated' : null;

function viewReview() {
  const c = S.career, rv = (c.reviews || []).find(r => r.season === S.ui.review);
  if (!rv) return `${header({ title: 'Season review', back: 'reviewDone' })}<main><div class="empty">No review stored for this season.</div></main>`;
  const latest = rv.season === c.season - 1 && c.round === 0, b = rv.board, out = OUTCOME(rv), a = rv.awards;
  const award = (label, p, stat) => p ? `<div class="li"><div class="grow"><div class="s">${label}</div><div class="t">${esc(p.name)} <span class="muted sm">${esc(p.pos)}${p.age ? ` · ${p.age}` : ''}</span></div></div><span class="sm" style="font-weight:700">${stat}</span></div>` : '';
  const tie = r => `<div class="li"><span class="tag ${r.won ? 'xi' : 'out'}">${r.won ? 'W' : 'L'}</span><div class="grow"><div class="t">${esc(r.opp)} <span class="muted sm">(${r.venue})</span></div><div class="s">${esc(r.round)}</div></div><span class="num" style="font-weight:700">${r.score}${r.pens ? ` <span class="sm muted">p ${r.pens}</span>` : ''}</span></div>`;
  const fin = rv.finance, n = rv.next;
  const devRow = r => `<div class="li"><div class="grow t">${esc(r.name)}</div><span class="sm muted num">${r.before} → </span><b class="num">${r.after}</b><span class="sm num ${r.after < r.before ? 'red' : ''}" style="min-width:34px;text-align:right">${signed(r.after - r.before)}</span></div>`;
  const po = rv.playoff;
  return `${header({ title: `Season ${rv.season} review`, back: 'reviewDone' })}<main class="review">
  <div class="card rv-hero">
    <div class="sm muted">${esc(rv.club)} · ${divName(rv.division)}</div>
    <div class="row" style="gap:14px;align-items:flex-end;margin-top:6px"><div class="rv-pos">${C.ordinal(rv.pos)}</div><div><div style="font-weight:700;font-size:18px">${rv.pts} points</div><div class="sm muted num">W${rv.record.w} D${rv.record.d} L${rv.record.l} · Goals ${rv.record.gf}–${rv.record.ga}</div></div></div>
    ${out ? `<div class="rv-out ${rv.relegated ? 'bad' : ''}">${esc(out)}</div>` : ''}
    <div class="sm" style="margin-top:10px">Objective: ${esc(rv.objective.label)} · <b class="${rv.met ? '' : 'red'}">${rv.met ? 'achieved' : 'missed'}</b></div>
  </div>

  <div class="h2">Board verdict</div>
  <div class="card rv-board"><div class="row" style="gap:14px"><div class="rv-grade g-${b.grade[0]}">${b.grade}</div><div class="grow"><div style="font-weight:700;font-size:18px">${esc(b.title)}</div>
    <div class="sm muted">Confidence ${b.before}% → <b>${b.after}%</b> (${signed(b.change)})</div><div class="bar"><i class="${b.after < 30 ? 'r' : ''}" style="width:${b.after}%"></i></div></div></div>
    <ul class="rv-lines">${b.lines.map(l => `<li>${esc(l)}</li>`).join('')}${b.sacked ? '<li><b class="red">The board has ended your time at the club.</b></li>' : ''}</ul>
    ${rv.rep ? `<div class="sm" style="margin-top:10px">Your reputation: <b>${esc(rv.rep.tier)}</b> ${rv.rep.before.toFixed(0)} → <b>${rv.rep.after.toFixed(0)}</b> (${signed(rv.rep.change, v => v.toFixed(1))})</div>` : ''}</div>
  ${latest && c.offers?.list?.length ? offersBlock(c) : rv.offers?.length ? `<p class="note">Offers that summer: ${rv.offers.map(o => esc(o.name)).join(', ')}.</p>` : ''}

  <div class="h2">Final table <small>${divName(rv.division)}</small></div>
  <table class="tbl rv-tbl"><thead><tr><th></th><th>Club</th><th>P</th><th>GD</th><th>Pts</th></tr></thead><tbody>
  ${rv.table.map(r => `<tr class="z-${C.zone(rv.division, r.pos)} ${r.user ? 'me' : ''}"><td class="p">${r.pos}</td><td class="club">${esc(r.name)}</td><td>${r.p}</td><td>${r.gd > 0 ? '+' : ''}${r.gd}</td><td class="pts">${r.pts}</td></tr>`).join('')}</tbody></table>
  ${po && (po.semi || po.final) ? `<div class="h2">Play-offs</div><div class="list">${po.semi ? tie({ ...po.semi, round: 'Semi-final' }) : ''}${po.final ? tie({ ...po.final, round: 'Final' }) : ''}</div>` : ''}

  <div class="h2">${C.CUP_NAME} <small>${rv.cup.finish ? esc(rv.cup.finish) : rv.cup.run.length ? '' : 'Did not enter'}</small></div>
  <div class="list">${rv.cup.run.map(tie).join('') || '<div class="li"><div class="grow sm muted">No cup ties this season.</div></div>'}
  ${rv.cup.winner && rv.cup.finish !== 'Winners' ? `<div class="li"><div class="grow sm muted">Won by ${esc(rv.cup.winner)}${rv.cup.winnerDiv != null ? ` (${divName(rv.cup.winnerDiv)})` : ''}</div></div>` : ''}</div>

  <div class="h2">Awards</div>
  <div class="list">${award('Player of the season', a.player, a.player ? `${a.player.avg.toFixed(2)} avg` : '')}${award('Top scorer', a.scorer, a.scorer ? `${a.scorer.goals} goals` : '')}${award('Most assists', a.assists, a.assists ? `${a.assists.assists} assists` : '')}${award('Most appearances', a.apps, a.apps ? `${a.apps.apps} games` : '')}${award('Young player', a.young, a.young ? `${a.young.avg.toFixed(2)} avg` : '')}</div>

  ${rv.events?.length ? `<div class="h2">Club events</div><div class="list">${rv.events.map(e => `<div class="li"><div class="grow"><div class="t">${esc(e.title)}</div><div class="s">${e.auto ? 'Assistant: ' : ''}${esc(e.choice)}</div></div></div>`).join('')}</div>` : ''}

  <div class="h2">Development <small>over the summer</small></div>
  ${rv.development.up.length || rv.development.down.length ? `<div class="list">${rv.development.up.map(devRow).join('')}${rv.development.down.map(devRow).join('')}</div>` : ''}
  <p class="note">Squad average change: <b>${signed(rv.development.avg, v => v.toFixed(2))}</b> OVR.${rv.departures.retired.length ? ` Retired: ${rv.departures.retired.map(esc).join(', ')}.` : ''}</p>

  <div class="h2">Finances</div>
  <table class="ledger"><tbody>
  <tr class="sec"><td colspan="2">Income</td></tr>${fin.income.map(x => `<tr><td>${esc(x.l)}</td><td class="num">${fmtMoney(x.v)}</td></tr>`).join('')}<tr class="tot"><td>Total income</td><td class="num">${fmtMoney(fin.tin)}</td></tr>
  <tr class="sec"><td colspan="2">Spending</td></tr>${fin.spend.map(x => `<tr><td>${esc(x.l)}</td><td class="num">${fmtMoney(x.v)}</td></tr>`).join('')}<tr class="tot"><td>Total spending</td><td class="num">${fmtMoney(fin.tout)}</td></tr>
  <tr class="net"><td>Profit / loss</td><td class="num ${fin.net < 0 ? 'red' : ''}">${fin.net >= 0 ? '+' : '−'}${fmtMoney(Math.abs(fin.net))}</td></tr></tbody></table>
  <p class="note">Bank balance at the end of the season: <b class="${fin.balance < 0 ? 'red' : ''}">${fmtMoney(fin.balance)}</b>.</p>

  ${rv.departures.expired.length || rv.departures.loans.length ? `<div class="h2">Departures</div><div class="list">${rv.departures.expired.map(p => `<div class="li"><span class="pos ${p.pos}">${p.pos}</span><div class="grow"><div class="t">${esc(p.name)}</div><div class="s">Contract expired · age ${p.age}</div></div><span class="ovr num">${p.ovr}</span></div>`).join('')}${rv.departures.loans.map(t => `<div class="li"><div class="grow sm">${esc(t)}</div></div>`).join('')}</div>` : ''}

  <div class="h2">Around the leagues</div>
  <div class="list wrap">${rv.elsewhere.map(e => `<div class="li"><div class="grow"><div class="t">${divName(e.div)}</div><div class="s">Champions: ${esc(e.champion)}</div>${e.up.length && e.div > 0 ? `<div class="s">Up: ${e.up.map(esc).join(', ')}</div>` : ''}${e.down.length ? `<div class="s">Down: ${e.down.map(esc).join(', ')}</div>` : ''}</div></div>`).join('')}
  ${rv.cup.winner ? `<div class="li"><div class="grow"><div class="t">${C.CUP_NAME}</div><div class="s">Winners: ${esc(rv.cup.winner)}</div></div></div>` : ''}</div>

  ${n ? `<div class="h2">Season ${n.season} ahead <small>${divName(n.division)}</small></div>
  <div class="card"><div class="kv"><div><span>Objective</span><b>${esc(n.objective.label)}</b></div><div><span>Transfer budget</span><b>${fmtMoney(n.budget)}</b></div><div><span>Wage bill</span><b class="${n.wageBill > n.wageBudget ? 'red' : ''}">${fmtMoney(n.wageBill)}/wk</b></div><div><span>Wage budget</span><b>${fmtMoney(n.wageBudget)}/wk</b>${n.wagePrev && n.wagePrev !== n.wageBudget ? `<span>was ${fmtMoney(n.wagePrev)}</span>` : ''}</div><div><span>Squad</span><b>${n.squadSize} players</b></div><div><span>Balance</span><b>${fmtMoney(n.balance)}</b></div></div>
  ${n.expiring.length ? `<p class="note">Contracts ending after season ${n.season}: ${n.expiring.map(esc).join(', ')}. Renew in Transfers › Squad before they leave.</p>` : ''}
  ${n.academy.length ? `<p class="note">Academy intake: ${n.academy.map(p => `${esc(p.name)} (${p.pos})`).join(', ')}.</p>` : ''}</div>` : ''}
  <button class="btn ${b.sacked ? 'dark' : ''}" data-act="reviewDone" style="margin-top:18px">${b.sacked && latest ? 'Continue' : latest ? `${icon('play')} Start season ${n.season}` : 'Done'}</button>
  </main>`;
}

// ---------- squad ----------
function statusOf(c, id) {
  const i = c.lineup.xi.indexOf(id);
  if (i >= 0) return { k: 'xi', label: FORMATIONS[c.tactics.formation][i][0], order: i };
  const j = c.lineup.subs.indexOf(id);
  if (j >= 0) return { k: 'sub', label: 'SUB', order: 20 + j };
  return { k: 'res', label: '', order: 40 };
}
/** Plain-words return date for an injured or suspended user player. */
function matchLabel(c, x) {
  const opp = x.opp ? C.clubById(c, x.opp)?.name : null;
  const what = x.kind === 'league' ? `Matchday ${x.round + 1}` : x.kind;
  return `${what}${opp ? ` ${x.home ? 'vs' : 'at'} ${opp}` : ''} · ${roundDate(c.season, x.round)}`;
}
function absence(c, p) {
  const r = C.returnInfo(c, p); if (!r) return null;
  const why = r.why === 'injured' ? 'Injured' : p.susWhy === 'yellows' ? 'Suspended (5 yellow cards)' : p.susWhy === 'red' ? 'Suspended (red card)' : 'Suspended';
  return { ...r, why, miss: `misses the next ${r.n === 1 ? 'match' : `${r.n} matches`}`, backText: r.back ? `Available again for ${matchLabel(c, r.back)}${r.sooner ? ' (sooner if he plays a cup tie in between)' : ''}` : 'Out for the rest of the season' };
}
const unTag = p => p.injury ? `<span class="tag out">INJ ${p.injury}</span>` : p.suspended ? `<span class="tag out sus">${p.susWhy === 'red' ? '<i class="rc"></i>' : 'BAN'} ${p.suspended}</span>` : '';
function unavailableBlock(c) {
  const out = C.squad(c).filter(p => p.injury || p.suspended);
  if (!out.length) return '';
  return `<div class="h2">Unavailable <small>${out.length}</small></div><div class="list unav">${out.map(p => { const a = absence(c, p); return `<button class="li" data-act="player" data-id="${p.id}">${posTag(p)}<div class="grow"><div class="t">${esc(p.name)} ${unTag(p)}</div><div class="s"><b class="red">${a.why}</b> · ${a.miss}</div><div class="s">${esc(a.backText)}</div></div><span class="ovr num">${p.ovr}</span></button>`; }).join('')}</div>`;
}
function playerRow(p, extra = '') {
  const c = S.career, st = statusOf(c, p.id);
  const un = unTag(p);
  const tag = st.k === 'xi' ? `<span class="tag xi">${st.label}</span>` : st.k === 'sub' ? '<span class="tag sub">SUB</span>' : '';
  return `<button class="li" data-act="player" data-id="${p.id}">${posTag(p)}<div class="grow"><div class="t">${esc(p.name)}${c.lineup.captain === p.id ? '<span class="cap">C</span>' : ''}${p.listed ? ' <span class="tag">LISTED</span>' : ''}</div>
  <div class="s">Age ${p.age} · Fit ${p.fitness} · Form ${p.form.toFixed(1)} · Mor ${Math.round(p.morale)}</div></div>${un}${tag}
  <div class="mbars" aria-hidden="true">${bar(p.fitness, 100, 80)}${bar(formTo100(p.form), 100, 40)}${bar(p.morale, 100, 45)}</div><span class="ovr num">${p.ovr}</span>${extra}</button>`;
}
function viewSquad() {
  const c = S.career; C.ensureLineup(c); // banned or injured players never sit in the XI
  const sq = C.squad(c);
  const sorted = [...sq].sort((a, b) => statusOf(c, a.id).order - statusOf(c, b.id).order || b.ovr - a.ovr);
  const xi = sorted.filter(p => statusOf(c, p.id).k === 'xi'), subs = sorted.filter(p => statusOf(c, p.id).k === 'sub'), res = sorted.filter(p => statusOf(c, p.id).k === 'res');
  const tired = xi.filter(p => p.fitness < 80).length;
  const acad = c.academy.map(P).filter(Boolean), tab = S.ui.squadTab;
  const seg = `<div class="seg" style="margin-bottom:12px">${[['all', 'Squad'], ['dev', 'Development'], ['morale', 'Morale']].map(([k, l]) => `<button class="${tab === k ? 'on' : ''}" data-act="sqTab" data-k="${k}">${l}</button>`).join('')}</div>`;
  if (tab === 'dev' || tab === 'morale') return `${header({ title: 'Squad' })}<main>${seg}${tab === 'dev' ? devTab(c) : moraleTab(c)}</main>`;
  return `${header({ title: 'Squad', right: `<button class="iconbtn" data-act="autoPick" aria-label="Auto pick">${icon('wand')}</button>` })}<main>
  ${seg}
  <div class="row" style="gap:10px"><button class="btn ghost" data-act="autoPick">${icon('wand')} Pick strongest XI</button><button class="btn ghost" data-act="rotate" ${tired ? '' : 'disabled'}>${icon('pulse')} Rotate tired${tired ? ` (${tired})` : ''}</button></div>
  ${unavailableBlock(c)}
  <div class="legend"><span>Fitness</span><span>Form</span><span>Morale</span></div>
  <div class="h2" style="margin-top:6px">Starting XI <small>${formationLabel(c.tactics.formation)}</small></div><div class="list">${xi.map(p => playerRow(p)).join('')}</div>
  <div class="h2">Substitutes <small>${subs.length}/7</small></div><div class="list">${subs.map(p => playerRow(p)).join('') || '<div class="empty">No substitutes selected</div>'}</div>
  <div class="h2">Reserves <small>${sq.length} players</small></div><div class="list">${res.map(p => playerRow(p)).join('') || '<div class="empty">Everyone is in the matchday squad</div>'}</div>
  <div class="h2">Academy <small>${acad.length} prospects</small></div><div class="list">${acad.map(p => `<button class="li" data-act="player" data-id="${p.id}">${posTag(p)}<div class="grow"><div class="t">${esc(p.name)}</div><div class="s">Age ${p.age} · Potential ${p.potential}</div></div><span class="ovr num">${p.ovr}</span></button>`).join('') || '<div class="empty">No academy prospects</div>'}</div>
  </main>`;
}

// ---------- reports ----------
const ATTR_NAME = { att: 'Attacking', def: 'Defending', pas: 'Passing', pac: 'Pace', sta: 'Stamina', gk: 'Goalkeeping' };
function trainingSummary(c) {
  const t = c.trainReport, sq = C.squad(c);
  let out = '';
  if (t && t.season === c.season) {
    const g = t.gains.map(x => ({ p: P(x.id), a: x.attr })).filter(x => x.p);
    out += `<div class="h2">Last week <small>${esc(t.focus)} · ${esc(t.intensity)}</small></div>
    <div class="list">${g.map(x => `<div class="li">${posTag(x.p)}<div class="grow t">${esc(x.p.name)}</div><span class="sm" style="font-weight:600">${ATTR_NAME[x.a]} +1</span></div>`).join('') || '<div class="li"><div class="grow sm muted">No attribute gains this week.</div></div>'}
    ${t.injuries.map(id => P(id)).filter(Boolean).map(p => `<div class="li"><span class="tag out">INJ</span><div class="grow t">${esc(p.name)}</div><span class="sm red">Training knock</span></div>`).join('')}</div>
    <p class="note">Squad fitness changed by ${t.fitness >= 0 ? '+' : ''}${t.fitness} on average in training.</p>`;
  }
  const rows = R.devReview(c, sq, club()).filter(r => r.trainingPoints > 0).sort((a, b) => b.trainingPoints - a.trainingPoints).slice(0, 6);
  if (rows.length) out += `<div class="h2">This season</div><div class="list">${rows.map(r => `<div class="li">${posTag(r.p)}<div class="grow"><div class="t">${esc(r.p.name)}</div><div class="s">${Object.entries(r.gains).map(([k, v]) => `${ATTR_NAME[k]} +${v}`).join(' · ')}</div></div><span class="ovr num">${r.p.ovr}</span></div>`).join('')}</div>`;
  return out + '<p class="note">Young players gain most. Players who get minutes train better, and better training facilities speed things up.</p>';
}
function devTab(c) {
  const rows = R.devReview(c, C.squad(c), club()), avg = rows.reduce((t, r) => t + r.change, 0) / Math.max(1, rows.length);
  const needs = rows.filter(r => r.p.age <= 23 && r.proj.playF < 0.8 && r.p.ovr < r.p.potential);
  const ls = c.lastSummer;
  return `<div class="trio" style="margin:6px 0 14px"><div><b>${avg >= 0 ? '+' : ''}${avg.toFixed(1)}</b><span>Avg OVR change</span></div><div><b>${rows.filter(r => r.change > 0).length}</b><span>Improved</span></div><div><b class="${needs.length ? 'red' : ''}">${needs.length}</b><span>Need minutes</span></div></div>
  <p class="note" style="margin-top:0">Change since the start of season ${c.season}. The summer projection uses each player's age, potential, appearances and your training facilities (appearances count: 0 apps gives 55% of normal growth, 30+ gives 130%).</p>
  <div class="list">${rows.map(r => `<button class="li" data-act="player" data-id="${r.p.id}">${posTag(r.p)}<div class="grow"><div class="t">${esc(r.p.name)}</div><div class="s">Age ${r.p.age} · Pot ${r.p.potential} · ${r.p.apps} apps · ${esc(r.proj.note)}${r.proj.delta ? ` (summer ${r.proj.delta > 0 ? '+' : ''}${r.proj.delta})` : ''}</div></div>
    <div style="text-align:right;flex:none"><div class="ovr num" style="width:auto">${r.p.ovr}</div><div class="sm ${r.change > 0 ? '' : r.change < 0 ? 'red' : 'muted'}" style="font-weight:600">${r.change > 0 ? '+' : ''}${r.change} from ${r.start}</div></div></button>`).join('')}</div>
  ${ls ? `<div class="h2">Summer ${ls.season} → ${ls.season + 1}</div><div class="list">${ls.rows.filter(r => r.after !== r.before || r.retired).slice(0, 12).map(r => `<div class="li"><div class="grow"><div class="t">${esc(r.name)}</div><div class="s">${r.retired ? 'Retired' : `Age ${r.age + 1}`}</div></div><span class="sm ${r.after > r.before ? '' : 'red'}" style="font-weight:700">${r.retired ? '' : `${r.before} → ${r.after}`}</span></div>`).join('') || '<div class="empty">No changes over the summer.</div>'}</div>` : ''}`;
}
function moraleTab(c) {
  const sq = C.squad(c), roles = R.squadRoles(sq, c.tactics.formation), sorted = [...sq].sort((a, b) => a.morale - b.morale);
  const avg = sq.reduce((t, p) => t + p.morale, 0) / Math.max(1, sq.length);
  return `<div class="trio" style="margin:6px 0 14px"><div><b>${Math.round(avg)}</b><span>Average</span></div><div><b class="${sq.some(p => p.morale < 35) ? 'red' : ''}">${sq.filter(p => p.morale < 35).length}</b><span>Unhappy</span></div><div><b>${sq.filter(p => p.morale >= 80).length}</b><span>Delighted</span></div></div>
  <p class="note" style="margin-top:0">Morale moves with results, playing time against each player's expected role, transfer listing, contract uncertainty and blocked moves, and settles back toward normal over time. It changes match performance by up to about 3%. Players below 30 refuse new contracts.</p>
  <div class="list">${sorted.map(p => { const top = (p.mlog || [])[0]; return `<button class="li" data-act="player" data-id="${p.id}">${posTag(p)}<div class="grow"><div class="t">${esc(p.name)}</div><div class="s">${roles[p.id]} · ${top ? `${top.d > 0 ? '+' : ''}${top.d} ${esc(top.why.toLowerCase())}` : 'No recent changes'}</div></div><div style="text-align:right;flex:none"><div class="ovr num" style="width:auto;${p.morale < 35 ? 'color:var(--red)' : ''}">${Math.round(p.morale)}</div><div class="sm muted">${R.moraleLabel(p.morale)}</div></div></button>`; }).join('')}</div>`;
}

// ---------- tactics ----------
const PX = x => 22 + x * 256, PY = y => 386 - y * 380;
// Arrow for a run: direction in pitch units (x right, y towards goal), drawn from the player.
const RUN_DIR = { overlap: [0.1, 0.16], invert: [0.14, 0.1], stay: [0, -0.07], beyond: [0, 0.17], hold: [0, -0.06], inside: [0.13, 0.08], outside: [0.09, 0.12], behind: [0, 0.15], drop: [0, -0.12] };
function runArrow(role, run, x, y) {
  if (!runOf(role, run)) return '';
  let [dx, dy] = RUN_DIR[run];
  const side = x < 0.5 ? -1 : 1;
  if (run === 'inside' || run === 'invert') dx *= -side; else if (run === 'overlap' || run === 'outside') dx *= side; // inside goes to the middle, the others hug the flank
  const x1 = PX(x), y1 = PY(y) - (dy > 0 ? 17 : -17), x2 = PX(Math.max(0.03, Math.min(0.97, x + dx))), y2 = PY(y + dy) - (dy > 0 ? 17 : -17);
  return `<path class="runa" d="M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}" marker-end="url(#runHead)"/>`;
}
function pitchSVG(c) {
  const f = FORMATIONS[c.tactics.formation], custom = c.tactics.formation === CUSTOM, runs = c.tactics.runs || [];
  const arrows = f.map(([role, x, y], i) => runArrow(role, runs[i], x, y)).join('');
  // When players stand close together, drop the labels that would collide.
  const near = (i, below) => custom && f.some(([, x2, y2], j) => { if (j === i) return false; const dx = Math.abs(PX(x2) - PX(f[i][1])), dy = PY(y2) - PY(f[i][2]); return dx < 46 && (below ? dy > 0 && dy < 58 : dy < 0 && dy > -58); });
  const marks = f.map(([role, x, y], i) => {
    const p = P(c.lineup.xi[i]);
    const cx = PX(x), cy = PY(y), hideName = near(i, true), hideRole = near(i, false);
    const tired = p && p.fitness < 80;
    return `<g class="pm ${role === 'GK' ? 'gk' : ''} ${tired ? 'tired' : ''}" data-act="slot" data-i="${i}" role="button" aria-label="${role} ${p ? esc(p.name) : 'empty'}">
      <circle class="hit" cx="${cx}" cy="${cy}" r="22" fill="transparent"/>
      <circle class="ring" cx="${cx}" cy="${cy}" r="17" fill="none" stroke="transparent" stroke-width="2"/><circle class="dot" cx="${cx}" cy="${cy}" r="13.5"/>
      <text class="o" x="${cx}" y="${cy + 3.2}">${p ? p.ovr : '–'}</text>${hideName ? '' : `<text x="${cx}" y="${cy + 27}">${p ? surname(p.name) : role}</text>`}${custom && role !== 'GK' && !hideRole ? `<text class="rl" x="${cx}" y="${cy - 19}">${role}</text>` : ''}</g>`;
  }).join('');
  // Area bands meet halfway between the areas' limits, so they never overlap.
  const edges = [[ZONES.def[0] - 0.05, (ZONES.def[1] + ZONES.mid[0]) / 2], [(ZONES.def[1] + ZONES.mid[0]) / 2, (ZONES.mid[1] + ZONES.att[0]) / 2], [(ZONES.mid[1] + ZONES.att[0]) / 2, ZONES.att[1] + 0.06]];
  const zones = custom ? [['def', 'Defence'], ['mid', 'Midfield'], ['att', 'Attack']].map(([k, l], j) => { const [lo, hi] = edges[j]; return `<rect class="zone z-${k}" x="7" y="${PY(hi).toFixed(1)}" width="286" height="${(PY(lo) - PY(hi)).toFixed(1)}"/><text class="zl" transform="translate(289 ${(PY(hi) + 5).toFixed(1)}) rotate(90)" text-anchor="start">${l}</text>`; }).join('') : '';
  return `<div class="pitch ${custom ? 'custom' : ''}"><svg viewBox="0 0 300 410" role="img" aria-label="Formation ${formationLabel(c.tactics.formation)}">
  <defs><marker id="runHead" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="var(--red)"/></marker></defs>
  <rect x="6" y="6" width="288" height="398" rx="14" fill="var(--pitch)" stroke="var(--pitch-line)" stroke-width="1.5"/>
  ${zones}
  <path d="M6 205h288" stroke="var(--pitch-line)" stroke-width="1.5"/><circle cx="150" cy="205" r="38" fill="none" stroke="var(--pitch-line)" stroke-width="1.5"/>
  <rect x="80" y="6" width="140" height="56" fill="none" stroke="var(--pitch-line)" stroke-width="1.5"/><rect x="118" y="6" width="64" height="22" fill="none" stroke="var(--pitch-line)" stroke-width="1.5"/>
  <rect x="80" y="348" width="140" height="56" fill="none" stroke="var(--pitch-line)" stroke-width="1.5"/><rect x="118" y="382" width="64" height="22" fill="none" stroke="var(--pitch-line)" stroke-width="1.5"/>
  ${arrows}${marks}</svg></div>`;
}
const OPT_META = { mentality: ['sliders', 'Mentality'], style: ['bolt', 'Playing Style'], press: ['shield', 'Pressing'], width: ['width', 'Width'] };
function viewTactics() {
  const c = S.career, cl = club(), fx = C.userFixture(c);
  C.ensureLineup(c);
  const home = fx ? fx.h === cl.id && !fx.neutral : true;
  const R = teamRating(c, cl.id, c.lineup.xi, c.tactics.formation, home);
  let scout = '', proj = '', A;
  if (fx) {
    const os = C.opponentSetup(c, fx), oppId = os.club.id, oR = lineupRatings(C.squad(c, oppId), os.xi, os.tactics.formation, !home && !fx.neutral);
    A = assess(R, c.tactics, oR, os.tactics, tacticFam(cl, c.tactics));
    const px = projectXg(R, c.tactics, oR, os.tactics), ox = projectXg(oR, os.tactics, R, c.tactics);
    const ot = C.divTable(c, os.club.division), opos = ot.findIndex(r => r.id === oppId) + 1;
    const key = os.xi.map(P).filter(Boolean).sort((a, b) => b.ovr - a.ovr)[0];
    const lines = [['Attack', R.att, oR.att], ['Midfield', R.mid, oR.mid], ['Defence', R.def, oR.def], ['Keeper', R.gk, oR.gk]];
    const strongest = lines.slice(0, 3).sort((a, b) => b[2] - a[2])[0][0].toLowerCase(), weakest = lines.slice(0, 3).sort((a, b) => a[2] - b[2])[0][0].toLowerCase();
    proj = `<div class="card"><div class="row between"><div><div class="sm muted">Projected xG</div><div style="font-size:28px;font-weight:800" class="num">${px.xg.toFixed(2)} <span class="muted" style="font-weight:600">–</span> ${ox.xg.toFixed(2)}</div></div><div style="text-align:right"><div class="sm muted">Possession</div><div style="font-size:28px;font-weight:800" class="num">${Math.round(px.poss * 100)}%</div></div></div>
      ${lines.map(([n, a, b]) => `<div class="statline"><div class="row"><b class="num" style="font-size:17px">${a.toFixed(0)}</b><span>${n}</span><b class="num" style="font-size:17px;text-align:right">${b.toFixed(0)}</b></div><div class="dual"><i style="flex:${a}"></i><i style="flex:${b}"></i></div></div>`).join('')}</div>`;
    scout = `<div class="card stack"><div class="row">${badge(os.club, 36)}<div><div style="font-weight:700">${esc(os.club.name)}</div><div class="sm muted">${C.ordinal(opos)} · Form ${ot[opos - 1].form.join(' ') || '–'}</div></div></div>
      <div class="sm">Likely setup: <b>${formationLabel(os.tactics.formation)}</b>, ${os.tactics.mentality.toLowerCase()}, ${os.tactics.style.toLowerCase()} football, ${os.tactics.press.toLowerCase()} press.</div>
      <div class="sm">Strongest area: <b>${strongest}</b>. Weakest area: <b>${weakest}</b>.${oR.defPace < 60 ? ' Their defenders lack pace: direct balls and counters can hurt them.' : ''}${oR.passing < 58 ? ' Weak on the ball: high pressing should force errors.' : ''}${oR.stamina < 60 ? ' Low stamina: they may tire late on.' : ''}</div>
      ${key ? `<div class="sm">Key player: <b>${esc(key.name)}</b> (${key.pos}, ${key.ovr})</div>` : ''}<button class="linkbtn sm" style="align-self:flex-start" data-act="sheet" data-s="opp">Full scouting report ›</button></div>`;
  } else A = assess(R, c.tactics, null, null, tacticFam(cl, c.tactics));
  return `${header({ title: 'Tactics' })}<main><div class="wide2"><div>
  <div class="chips" role="tablist">${FORMATION_NAMES.map(f => `<button class="chip ${c.tactics.formation === f ? 'on' : ''}" data-act="formation" data-f="${f}">${f}</button>`).join('')}<button class="chip ${c.tactics.formation === CUSTOM ? 'on' : ''}" data-act="customForm">${c.customFormation ? formationLabel(CUSTOM, c.customFormation) : '+ Custom'}</button></div>
  ${pitchSVG(c)}
  ${c.tactics.formation === CUSTOM ? `<p class="note" style="text-align:center;margin-top:2px"><b>Drag</b> players to move them within their area. Their role changes with where they stand, and the shape is named for you. <b>Tap</b> a player to change who plays there or set his run.</p><div class="row" style="justify-content:center;gap:18px"><button class="linkbtn sm" data-act="customReset">Start again from ${esc(c.customFrom || '4-3-3')}</button></div>`
    : '<p class="note" style="text-align:center;margin-top:2px">Tap a player to change who plays there or set the run he makes. Choose <b>+ Custom</b> to design your own shape.</p>'}
  <div class="list">${Object.entries(OPT_META).map(([k, [ic, label]]) => `<button class="opt" data-act="sheet" data-s="opt" data-k="${k}">${icon(ic)}<span class="grow">${label}</span><span class="val">${c.tactics[k]}</span>${icon('chev', 'c')}</button>`).join('')}</div>
  </div><div>
  <div class="h2">Assessment</div>
  <div class="card stack">${A.pros.map(t => `<div class="row" style="align-items:flex-start"><span style="color:var(--ink)">${icon('check')}</span><span>${esc(t)}</span></div>`).join('')}${A.cons.map(t => `<div class="row" style="align-items:flex-start"><span class="red">${icon('x')}</span><span>${esc(t)}</span></div>`).join('') || ''}${!A.pros.length && !A.cons.length ? '<div class="muted">A balanced, low-risk approach with no glaring weaknesses or edges.</div>' : ''}</div>
  ${fx ? `<div class="h2">Matchup</div>${proj}<div class="h2">Scouting report</div>${scout}` : ''}
  <div class="h2">Season shot book</div>${seasonBlock(c, S.ui.shotMode || 'heat', S.ui.shotSel, id => c.world.players[id]?.name)}
  </div></div></main>`;
}

// ---------- transfers ----------
function viewTransfers() {
  const c = S.career, cl = club(), tf = S.ui.tf, open = WINDOW(c.round), talks = N.openTalks(c);
  let rows = [], body = '';
  if (tf.tab === 'market') {
    rows = Object.values(c.world.players).filter(p => !p.retired && !p.academyOf && p.clubId !== cl.id && (p.clubId || c.world.freeAgents.includes(p.id)));
    if (tf.pos !== 'ALL') rows = rows.filter(p => (tf.pos === 'DEF' ? ['CB', 'FB'] : tf.pos === 'MID' ? ['DM', 'CM', 'AM'] : tf.pos === 'ATT' ? ['WG', 'ST'] : [tf.pos]).includes(p.pos));
    rows = rows.filter(p => p.age <= tf.maxAge);
    if (tf.maxPrice) rows = rows.filter(p => askingPrice(p, c.world) <= tf.maxPrice);
  } else if (tf.tab === 'shortlist') rows = c.shortlist.map(P).filter(p => p && p.clubId !== cl.id);
  else if (tf.tab === 'squad') rows = C.squad(c);
  if (tf.tab === 'talks') body = talksList(c);
  else {
    const sortFn = { ovr: (a, b) => b.ovr - a.ovr, pot: (a, b) => potentialRange(b, c.scouted.includes(b.id), IF.benefit(club(), 'scouting'))[1] - potentialRange(a, c.scouted.includes(a.id), IF.benefit(club(), 'scouting'))[1], age: (a, b) => a.age - b.age, price: (a, b) => askingPrice(a, c.world) - askingPrice(b, c.world) }[tf.tab === 'squad' ? 'ovr' : tf.sort];
    rows.sort(sortFn);
    const shown = rows.slice(0, 60);
    const out = tf.tab === 'squad' ? (cl.loanedOut || []).map(P).filter(Boolean) : [];
    body = `<div class="list">${shown.map(p => tfRow(p, tf.tab === 'squad')).join('') || `<div class="empty">${tf.tab === 'shortlist' ? 'Star players in the market to track them here.' : 'No players match these filters.'}</div>`}</div>
    ${rows.length > 60 ? `<p class="note">Showing the top 60 of ${rows.length}. Narrow the filters to see more.</p>` : ''}
    ${out.length ? `<div class="h2">Out on loan</div><div class="list">${out.map(p => tfRow(p, true)).join('')}</div>` : ''}
    ${tf.tab === 'squad' ? '<p class="note">Open a player to renew his contract, invite bids or loan him out. Transfer-listed players attract more bids.</p>' : ''}`;
  }
  const bill = N.wageBill(c), wb = cl.wageBudget || N.wageBudgetFor(cl, c.world.players), dl = N.DEADLINE(c.round);
  const winSub = open ? (dl ? 'Deadline day: closes after this round' : c.round <= 4 ? 'Summer, closes after matchday 5' : 'January, closes after matchday 23') : c.round < 19 ? 'Reopens matchday 20' : 'Reopens in the summer';
  return `${header({ title: 'Transfers' })}<main>
  <div class="trio tf3"><div><b>${fmtMoney(cl.budget)}</b><span>Budget</span></div><div><b class="${bill > wb ? 'red' : ''}">${fmtMoney(bill)}</b><span>Wages / ${fmtMoney(wb)} wk</span></div><div><b class="${open ? 'red' : ''}">${open ? (dl ? 'Deadline' : 'Open') : 'Closed'}</b><span>Window</span></div></div>
  <p class="note" style="margin-top:6px">${winSub}</p>
  <div class="seg" style="margin-top:10px">${[['market', 'Market'], ['shortlist', `Shortlist${c.shortlist.length ? ` (${c.shortlist.length})` : ''}`], ['talks', `Talks${talks.length ? ` (${talks.length})` : ''}`], ['squad', 'Squad']].map(([k, l]) => `<button class="${tf.tab === k ? 'on' : ''}" data-act="tfTab" data-k="${k}">${l}</button>`).join('')}</div>
  ${tf.tab === 'market' ? `<div class="chips" style="margin-top:12px">${['ALL', 'GK', 'DEF', 'MID', 'ATT'].map(p => `<button class="chip ${tf.pos === p ? 'on' : ''}" data-act="tfPos" data-p="${p}">${p === 'ALL' ? 'All' : p}</button>`).join('')}</div>
  <div class="row" style="gap:8px;margin-top:4px">
    <label class="field" style="margin:0;flex:1"><span>Sort</span><select data-change="tfSort">${[['ovr', 'Ability'], ['pot', 'Potential'], ['age', 'Age'], ['price', 'Price']].map(([k, l]) => `<option value="${k}" ${tf.sort === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="field" style="margin:0;flex:1"><span>Max age</span><select data-change="tfAge">${[40, 30, 25, 21].map(a => `<option value="${a}" ${tf.maxAge === a ? 'selected' : ''}>${a === 40 ? 'Any' : '≤ ' + a}</option>`).join('')}</select></label>
    <label class="field" style="margin:0;flex:1"><span>Max price</span><select data-change="tfPrice">${[0, 5e5, 2e6, 5e6, 15e6].map(a => `<option value="${a}" ${tf.maxPrice === a ? 'selected' : ''}>${a ? fmtMoney(a) : 'Any'}</option>`).join('')}</select></label>
  </div>
  <p class="note">Scouting reports available: <b>${Math.floor(c.scoutPoints)}</b>. Scouting reveals a player's exact potential.</p>` : '<div style="height:12px"></div>'}
  ${body}
  </main>`;
}
const KIND = { buy: 'Signing', loan: 'Loan in', sell: 'Bid received', loanOut: 'Loan out', renew: 'Contract' };
function talksList(c) {
  const open = N.openTalks(c).sort((a, b) => (b.incoming ? 1 : 0) - (a.incoming ? 1 : 0));
  const past = (c.talks || []).filter(t => t.status !== 'open').slice(-12).reverse();
  const row = t => { const p = P(t.pid); if (!p) return ''; const other = t.other && C.clubById(c, t.other);
    const st = t.status === 'open' ? (t.stage === 'terms' ? 'Agreeing terms' : t.incoming ? 'Your move' : 'Awaiting your offer') : { done: 'Completed', failed: 'Ended', expired: 'Expired' }[t.status];
    const amt = t.stage === 'terms' ? `${fmtMoney(t.ask)}/wk` : fmtMoney(t.ask ?? 0);
    return `<button class="li" data-act="talk" data-id="${t.id}">${posTag(p)}<div class="grow"><div class="t">${esc(p.name)} <span class="tag ${t.incoming && t.status === 'open' ? 'xi' : ''}">${KIND[t.kind]}</span></div><div class="s">${other && t.kind !== 'renew' ? esc(other.name) + ' · ' : ''}${st}</div></div><div class="sm ${t.status === 'open' ? 'red' : 'muted'}" style="font-weight:700">${t.status === 'open' ? amt : ''}</div></button>`; };
  return `<div class="list">${open.map(row).join('') || '<div class="empty">No talks in progress. Open a player to make an offer, ask about a loan or renew a contract.</div>'}</div>
  ${past.length ? `<div class="h2">Recent</div><div class="list">${past.map(row).join('')}</div>` : ''}`;
}
/** One line on how a target would fit your side (scouting.js). */
function fitLine(p) {
  const c = S.career, f = fitFor(C.squad(c), c.tactics, p); if (!f) return '';
  return `<div class="s">${esc(f.status)} (${f.role})${f.style ? ` · <span class="${f.style.tone === 'bad' ? 'red' : ''}" style="font-weight:600">${esc(f.style.text)}</span>` : ''}${f.traits.length ? ` · ${esc(f.traits.join(', '))}` : ''}</div>`;
}
function tfRow(p, own) {
  const c = S.career, sc = c.scouted.includes(p.id), [lo, hi] = potentialRange(p, sc, IF.benefit(club(), 'scouting'));
  const from = p.clubId ? C.clubById(c, p.clubId) : null;
  const price = own ? p.value : askingPrice(p, c.world), talk = N.talkFor(c, p.id);
  const ownNote = p.loan ? (p.loan.from === c.userClubId ? `On loan at ${esc(from?.name || '')}` : `On loan from ${esc(C.clubById(c, p.loan.from)?.name || '')}`) : `Contract S${p.contract}${p.contract <= c.season ? ' · expiring' : ''}${p.listed ? ' · Listed' : ''}`;
  return `<button class="li" data-act="player" data-id="${p.id}">${posTag(p)}<div class="grow"><div class="t">${esc(p.name)}${c.shortlist.includes(p.id) ? ` <span class="red">${icon('starFill', 'sm').replace('class="ic', 'style="width:14px;height:14px;vertical-align:-2px" class="ic')}</span>` : ''}${talk ? ' <span class="tag xi">TALKS</span>' : ''}${p.loan && !own ? ' <span class="tag">LOAN</span>' : ''}</div>
  <div class="s">${p.age} yrs · Pot ${lo === hi ? lo : `${lo}–${hi}`} · ${own ? ownNote : from ? esc(from.name) : 'Free agent'} · ${fmtMoney(p.wage)}/wk</div>${own ? '' : fitLine(p)}</div>
  <div style="text-align:right;flex:none"><div class="ovr num" style="width:auto">${p.ovr}</div><div class="sm ${own ? 'muted' : 'red'}" style="font-weight:600">${fmtMoney(price)}</div></div></button>`;
}

// ---------- negotiation sheet ----------
function sheetTalk(t) {
  const c = S.career; if (!t) return '';
  const p = P(t.pid), other = t.other && C.clubById(c, t.other), cl = club(), open = t.status === 'open';
  const who = { them: other?.name || 'Club', player: p.name.split(' ')[0], you: 'You', note: '' };
  const log = t.log.map(m => `<div class="msg ${m.who}">${m.who !== 'note' ? `<b>${esc(who[m.who])}</b>` : ''}${esc(m.text)}</div>`).join('');
  const dots = `<span class="patience" aria-label="Patience ${Math.max(0, t.patience)}">${[0, 1, 2, 3, 4].slice(0, Math.max(3, t.patience)).map(i => `<i class="${i < t.patience ? 'on' : ''}"></i>`).join('')}</span>`;
  let form = '', title = KIND[t.kind];
  if (open) {
    const shareSel = (id, v) => `<label class="field" style="margin:0;flex:1"><span>Wage share</span><select id="${id}">${Array.from({ length: 21 }, (_, i) => i * 5).map(x => `<option value="${x / 100}" ${Math.round(v * 100) === x ? 'selected' : ''}>${x}%</option>`).join('')}</select></label>`;
    const feeIn = (lbl, v) => `<label class="field" style="margin:0;flex:1"><span>${lbl} (£k)</span><input id="nfee" type="number" inputmode="numeric" min="0" step="10" value="${Math.round(v / 1e3)}"></label>`;
    if (t.stage === 'terms') {
      title = t.kind === 'renew' ? 'New contract' : 'Personal terms';
      form = `<div class="row" style="gap:8px"><label class="field" style="margin:0;flex:1"><span>Wage (£/wk)</span><input id="nwage" type="number" inputmode="numeric" min="0" step="100" value="${t.ask}"></label>
        <label class="field" style="margin:0;flex:1"><span>Years</span><select id="nyears">${[1, 2, 3, 4, 5].map(y => `<option ${y === t.years ? 'selected' : ''}>${y}</option>`).join('')}</select></label></div>
        <p class="note">Wage bill ${fmtMoney(N.wageBill(c))} of ${fmtMoney(cl.wageBudget)}/wk. Contract length away from his preference (${t.years} yr${t.years > 1 ? "s" : ""}) makes an offer worth less to him.${t.fee ? ` Agreed fee: ${fmtMoney(t.fee)}.` : ''}</p>`;
    } else if (t.kind === 'loan' || t.kind === 'loanOut') {
      form = `<div class="row" style="gap:8px">${feeIn('Loan fee', t.ask)}${shareSel('nshare', t.share)}</div>
        <p class="note">${p.name} earns ${fmtMoney(p.wage)}/wk. ${t.kind === 'loan' ? 'You pay the share; his club pays the rest.' : `${esc(other.name)} pay the share; you pay the rest.`} ${t.until === N.HALF_SEASON ? 'Until January.' : 'Until the end of the season.'}</p>`;
    } else form = `${feeIn(t.kind === 'sell' ? 'Your asking price' : 'Your offer', t.ask)}<p class="note">${t.kind === 'sell' ? `Market value ${fmtMoney(p.value)}.` : `Budget ${fmtMoney(cl.budget)}. Market value ${fmtMoney(p.value)}.`}</p>`;
  }
  const current = t.stage === 'terms' ? `${fmtMoney(t.ask)}/wk · ${t.years} yr${t.years > 1 ? "s" : ""}` : (t.kind === 'loan' || t.kind === 'loanOut') ? `${fmtMoney(t.ask)} · ${Math.round(t.share * 100)}% wages` : fmtMoney(t.ask);
  return `<h3><span>${title}: ${esc(p.name)}</span><span class="ovr num" style="font-size:26px;width:auto">${p.ovr}</span></h3>
  <div class="row" style="margin:-8px 0 10px;flex-wrap:wrap">${posTag(p)}<span class="muted">Age ${p.age} · ${fmtMoney(p.wage)}/wk now${other && t.kind !== 'renew' ? ' · ' + esc(other.name) : ''}</span></div>
  <div class="chat">${log}</div>
  ${open ? `<div class="row" style="justify-content:space-between;margin:12px 0 4px"><div><div class="sm muted">${t.incoming && t.stage !== 'terms' ? 'Their offer' : 'They want'}</div><div style="font-size:20px;font-weight:700">${current}</div></div><div style="text-align:right"><div class="sm muted">Patience</div>${dots}</div></div>
  ${form}
  <button class="btn" style="margin-top:14px" data-act="talkAccept" data-id="${t.id}">${t.incoming && t.stage !== 'terms' ? 'Accept offer' : 'Accept their terms'}</button>
  <div class="grid2" style="margin-top:10px"><button class="btn ghost" data-act="talkSubmit" data-id="${t.id}">${t.incoming && t.stage !== 'terms' ? 'Counter' : 'Submit offer'}</button><button class="btn ghost" data-act="talkWalk" data-id="${t.id}">${t.incoming && t.stage !== 'terms' ? 'Reject' : 'Walk away'}</button></div>`
  : `<p class="note">${{ done: 'Deal completed.', failed: 'These talks have ended.', expired: 'The window closed before a deal was done.' }[t.status]}</p>`}`;
}

// ---------- league ----------
function viewLeague() {
  const c = S.career, lg = S.ui.lg, d = lg.div ?? club().division;
  const tabs = [['table', 'Table'], ['fixtures', 'Fixtures'], ['cup', 'Cup'], ['scorers', 'Scorers'], ['history', 'History']];
  let body = '';
  if (lg.tab === 'table') {
    const t = C.divTable(c, d);
    body = `<table class="tbl"><thead><tr><th></th><th>Club</th><th>P</th><th>W</th><th>D</th><th>L</th><th class="hx">GF</th><th class="hx">GA</th><th>GD</th><th>Pts</th></tr></thead><tbody>
    ${t.map((r, i) => `<tr class="z-${C.zone(d, i + 1)} ${r.id === c.userClubId ? 'me' : ''}"><td class="p">${i + 1}</td><td class="club">${esc(C.clubById(c, r.id).name)}<div class="form mini" style="margin-top:3px">${r.form.map(f => `<span class="${f}">${f}</span>`).join('')}</div></td><td>${r.p}</td><td>${r.w}</td><td>${r.d}</td><td>${r.l}</td><td class="hx">${r.gf}</td><td class="hx">${r.ga}</td><td>${r.gd > 0 ? '+' : ''}${r.gd}</td><td class="pts">${r.pts}</td></tr>`).join('')}</tbody></table>
    <div class="zkey">${d === 0 ? '<span><i style="background:var(--ink)"></i>Champions</span>' : '<span><i style="background:var(--ink)"></i>Promotion</span><span><i style="background:var(--ink2)"></i>Play-offs</span>'}${d < 3 ? '<span><i style="background:var(--red)"></i>Relegation</span>' : ''}</div>
    ${playoffBlock(c, d)}`;
  } else if (lg.tab === 'fixtures') {
    const r = Math.min(37, lg.round ?? Math.min(c.round, 37));
    const fx = c.fixtures[d][r];
    body = `<div class="row between" style="margin-bottom:8px"><button class="iconbtn" data-act="lgRound" data-r="${r - 1}" ${r <= 0 ? 'disabled' : ''} aria-label="Previous">${icon('back')}</button><div style="font-weight:700">Matchday ${r + 1} · <span class="muted">${roundDate(c.season, r)}</span></div><button class="iconbtn" data-act="lgRound" data-r="${r + 1}" ${r >= 37 ? 'disabled' : ''} aria-label="Next">${icon('chev')}</button></div>
    <div class="list">${fx.map(f => { const h = C.clubById(c, f.h), a = C.clubById(c, f.a), me = f.h === c.userClubId || f.a === c.userClubId; return `<div class="li" style="${me ? 'font-weight:700' : ''}"><div class="grow t" style="text-align:right;${f.h === c.userClubId ? 'color:var(--red)' : ''}">${esc(h.name)}</div><div class="num" style="min-width:56px;text-align:center;font-weight:700">${f.hg != null ? `${f.hg} – ${f.ag}` : '<span class="muted">v</span>'}</div><div class="grow t" style="${f.a === c.userClubId ? 'color:var(--red)' : ''}">${esc(a.name)}</div></div>`; }).join('')}</div>`;
  } else if (lg.tab === 'cup') {
    body = cupView(c);
  } else if (lg.tab === 'scorers') {
    const ids = C.divClubs(c, d).flatMap(x => x.squad);
    const top = ids.map(P).filter(p => p && p.goals > 0).sort((a, b) => b.goals - a.goals || b.assists - a.assists).slice(0, 15);
    body = `<div class="list">${top.map((p, i) => `<div class="li"><span class="muted num" style="width:20px">${i + 1}</span><div class="grow"><div class="t" style="${p.clubId === c.userClubId ? 'color:var(--red)' : ''}">${esc(p.name)}</div><div class="s">${esc(C.clubById(c, p.clubId).name)} · ${p.assists} assists · ${p.apps} apps</div></div><span class="ovr num">${p.goals}</span></div>`).join('') || '<div class="empty">No goals scored yet.</div>'}</div>`;
  } else {
    const h = c.history;
    body = `<div class="kv"><div><span>Matches</span><b>${c.stats.played}</b></div><div><span>Record</span><b>${c.stats.w}-${c.stats.d}-${c.stats.l}</b></div><div><span>Win rate</span><b>${c.stats.played ? Math.round(c.stats.w / c.stats.played * 100) : 0}%</b></div><div><span>Goals</span><b>${c.stats.gf}–${c.stats.ga}</b></div><div><span>Promotions</span><b>${c.stats.promotions}</b></div><div><span>Trophies</span><b>${c.stats.trophies.length}</b></div></div>
    <div class="h2">Seasons <small>${(c.reviews || []).length ? 'Tap a season for its review' : ''}</small></div><div class="list">${h.slice().reverse().map(s => `<${hasReview(c, s.season) ? `button data-act="review" data-s="${s.season}"` : 'div'} class="li"><span class="pos">S${s.season}</span><div class="grow"><div class="t">${C.ordinal(s.pos)} · ${divName(s.div)}${s.club && (c.spells || []).length > 1 ? ` <span class="muted sm">${esc(s.club)}</span>` : ''}</div><div class="s">${s.pts} pts · ${esc(s.objective)}: ${s.met ? 'achieved' : 'missed'}${s.cup ? ` · Cup: ${esc(s.cup)}` : ''}</div></div>${s.promoted ? `<span class="tag xi">UP</span>` : s.relegated ? '<span class="tag out">DOWN</span>' : ''}${hasReview(c, s.season) ? icon('chev') : ''}</${hasReview(c, s.season) ? 'button' : 'div'}>`).join('') || '<div class="empty">Your first season is under way.</div>'}</div>
    ${c.stats.trophies.length ? `<div class="h2">Trophies</div><div class="list">${c.stats.trophies.map(t => `<div class="li">${icon('trophy')}<div class="grow t">${esc(t)}</div></div>`).join('')}</div>` : ''}`;
  }
  return `${header({ title: 'League' })}<main>
  <div class="chips">${C.DIVISIONS.map((n, i) => `<button class="chip ${d === i ? 'on' : ''}" data-act="lgDiv" data-d="${i}">${n}</button>`).join('')}</div>
  <div class="seg" style="margin:6px 0 14px">${tabs.map(([k, l]) => `<button class="${lg.tab === k ? 'on' : ''}" data-act="lgTab" data-k="${k}">${l}</button>`).join('')}</div>
  ${body}</main>`;
}
function cupView(c) {
  const cup = c.cup;
  if (!cup) return '<div class="empty">The National Cup starts next season.</div>';
  const me = c.userClubId, fin = C.cupFinish(cup, me);
  const divShort = id => divName(C.clubById(c, id).division);
  const line = f => { const h = C.clubById(c, f.h), a = C.clubById(c, f.a), w = C.tieWinner(f), mine = f.h === me || f.a === me;
    const nm = (cl, id, right) => `<div class="grow" style="min-width:0;${right ? 'text-align:right;' : ''}${w && w !== id ? 'opacity:.5;' : ''}"><div class="t" style="${id === me ? 'color:var(--red);' : ''}">${esc(cl.name)}</div><div class="s">${divShort(id)}</div></div>`;
    return `<div class="li ${mine ? 'me' : ''}">${nm(h, f.h, true)}<div class="num" style="min-width:64px;text-align:center;font-weight:700">${f.hg != null ? `${f.hg} – ${f.ag}${f.pens ? `<div class="sm muted">pens ${f.pens[0]}–${f.pens[1]}</div>` : ''}` : 'v'}</div>${nm(a, f.a)}</div>`; };
  const status = cup.winner ? `${esc(C.clubById(c, cup.winner).name)} won the cup.` : fin ? `${esc(club().name)}: out in the ${esc(fin.toLowerCase())}.` : cup.byes.includes(me) && cup.stage === 0 ? `${esc(club().name)} enter in the first round.` : `${esc(club().name)} are still in the cup.`;
  const sel = S.ui.lg.cupRound ?? Math.min(cup.stage, C.CUP_ROUNDS.length - 1);
  const R = C.CUP_ROUNDS[sel], ties = cup.rounds[sel].ties.slice().sort((x, y) => ((y.h === me || y.a === me) ? 1 : 0) - ((x.h === me || x.a === me) ? 1 : 0));
  return `<div class="card"><div style="font-weight:700;font-size:18px">${icon('trophy')} ${C.CUP_NAME} · Season ${c.season}</div><p class="sm muted" style="margin:6px 0 0">All 80 clubs. League Two and the bottom 12 of League One qualify for the first round, where the top 48 clubs enter. One match per tie, penalties if level. Semi-finals and final at a neutral venue.</p><p style="margin:8px 0 0;font-weight:600">${status}</p></div>
  <div class="chips" style="margin-top:12px">${C.CUP_ROUNDS.map((r, i) => `<button class="chip ${sel === i ? 'on' : ''}" data-act="cupRound" data-i="${i}" ${cup.rounds[i].ties.length ? '' : 'disabled'}>${r.key}</button>`).join('')}</div>
  <div class="h2" style="margin-bottom:2px">${esc(R.name)}</div><p class="note" style="margin:0 0 10px">${cup.rounds[sel].played ? 'Played' : `Played before matchday ${R.at + 1}`} · ${fmtMoney(R.prize)} to each winner${R.runnerUp ? `, ${fmtMoney(R.runnerUp)} to the runner-up` : ''}</p>
  <div class="list">${ties.map(line).join('') || '<div class="empty">Not drawn yet.</div>'}</div>`;
}
function playoffBlock(c, d) {
  const po = c.playoffs[d];
  if (!po) return '';
  const line = f => { const h = C.clubById(c, f.h), a = C.clubById(c, f.a); return `<div class="li"><div class="grow t" style="text-align:right">${esc(h.name)}</div><div class="num" style="min-width:64px;text-align:center;font-weight:700">${f.hg != null ? `${f.hg} – ${f.ag}${f.pens ? `<div class="sm muted">pens ${f.pens[0]}–${f.pens[1]}</div>` : ''}` : 'v'}</div><div class="grow t">${esc(a.name)}</div></div>`; };
  return `<div class="h2">Play-offs</div><div class="list">${po.semi.map(line).join('')}${po.final ? line(po.final) : ''}</div>`;
}

// ---------- sheets ----------
function sheetHtml() {
  const s = S.sheet, c = S.career;
  switch (s.type) {
    case 'player': return sheetPlayer(P(s.id));
    case 'board': return sheetBoard(c);
    case 'events': return sheetEvents(c);
    case 'job': return sheetJob(c, s.id);
    case 'talk': return sheetTalk((S.career.talks || []).find(t => t.id === s.id));
    case 'loanDur': return `<h3>${s.out ? 'Loan out' : 'Loan'}: ${esc(P(s.id).name)}</h3><p class="note" style="margin-top:0">How long for?</p><div class="list"><button class="opt" data-act="${s.out ? 'loanOut' : 'loanIn'}" data-id="${s.id}" data-dur="half" ${S.career.round >= N.HALF_SEASON ? 'disabled' : ''}><span class="grow">Until January</span></button><button class="opt" data-act="${s.out ? 'loanOut' : 'loanIn'}" data-id="${s.id}" data-dur="season"><span class="grow">${S.career.round >= N.HALF_SEASON ? 'Rest of the season' : 'Whole season'}</span></button></div>`;
    case 'slot': return sheetSlot(+s.i);
    case 'opt': {
      const desc = {
        mentality: { Defensive: 'Fewer players commit forward. Concede less, create less.', Balanced: 'A measured approach.', Attacking: 'More players join attacks. More chances, more exposure to counters.' },
        style: {
          Balanced: 'No set pattern: players pick the best option in front of them.',
          Possession: 'Patient build-up and short passing. Needs good passers; gives a deep defence time to reset.',
          'Tiki-taka': 'Quick one- and two-touch passing with constant movement. Very demanding on technique; a press punishes poor passers.',
          Gegenpressing: 'Swarm the ball the moment it is lost. Wins it back high, but tiring and leaves space behind if the press is beaten.',
          'Counter-attacking': 'Compact and narrow without the ball, quick and vertical with it. Gives up possession.',
          Direct: 'Long balls forward and players up for the knock-down. Strong, good-in-the-air forwards help; less accurate.',
          'Wing play': 'Full-backs push on, wingers stay wide, lots of crosses. Needs wide players; space behind the full-backs.',
          'Low block': 'Defend deep and narrow, press only in your own half. Saves energy, but invites pressure and creates little.',
        },
        press: { Low: 'Protects the space behind and saves energy. Gives away territory.', Medium: 'Presses in midfield.', High: 'Wins the ball high but drains fitness and leaves space behind.' },
        width: { Narrow: 'Crowds the centre for control.', Balanced: 'Uses the whole pitch.', Wide: 'Stretches the defence. Needs good wide players.' },
      }[s.k];
      return `<h3>${OPT_META[s.k][1]}</h3><div class="list">${OPTIONS[s.k].map(o => `<button class="opt" data-act="setOpt" data-k="${s.k}" data-v="${o}"><div class="grow"><div>${o}</div><div class="sm muted" style="font-weight:400">${desc[o]}</div></div>${c.tactics[s.k] === o ? `<span class="red">${icon('check')}</span>` : ''}</button>`).join('')}</div>`;
    }
    case 'play': return `<h3>Play match</h3><div class="list">${[['interactive', 'Interactive', 'About 45 seconds. Watch, substitute and change tactics live.', 'eye'], ['quick', 'Quick', 'About 15 seconds. Your assistant makes substitutions.', 'ff'], ['instant', 'Instant', 'Straight to the result.', 'bolt']].map(([k, l, d, ic]) => `<button class="opt" data-act="play" data-mode="${k}">${icon(ic)}<div class="grow"><div>${l}</div><div class="sm muted" style="font-weight:400">${d}</div></div>${S.prefs.speed === k ? `<span class="red">${icon('check')}</span>` : ''}</button>`).join('')}</div>
      ${C.ensureLineup(c).length ? `<p class="note">Some selected players were unavailable and have been replaced.</p>` : ''}`;
    case 'training': {
      const t = c.training;
      return `<h3 class="hrow">Training<button class="iconbtn hq" data-act="help" data-t="training" aria-label="Help">${icon('help')}</button></h3><div class="sm muted" style="margin-bottom:8px">Focus for the coming week</div><div class="list">${Object.entries(TRAINING).map(([k, v]) => `<button class="opt" data-act="setTrain" data-k="focus" data-v="${k}">${icon(k === 'Recovery' ? 'heart' : k === 'Bonding' ? 'smile' : k === 'Fitness' ? 'pulse' : 'dumbbell')}<div class="grow"><div>${k === 'Bonding' ? 'Team bonding' : k}</div><div class="sm muted" style="font-weight:400">${v.desc}</div></div>${t.focus === k ? `<span class="red">${icon('check')}</span>` : ''}</button>`).join('')}</div>
      <div class="sm muted" style="margin:16px 0 8px">Intensity</div><div class="seg">${Object.keys(INTENSITY).map(k => `<button class="${t.intensity === k ? 'on' : ''}" data-act="setTrain" data-k="intensity" data-v="${k}">${k}</button>`).join('')}</div>
      <p class="note">Higher intensity speeds up development but costs fitness and raises injury risk.</p>
      ${trainingSummary(c)}`;
    }
    case 'settings': return `<h3>Settings</h3><div class="sm muted" style="margin-bottom:8px">Appearance</div><div class="seg">${[['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']].map(([k, l]) => `<button class="${S.prefs.theme === k ? 'on' : ''}" data-act="theme" data-v="${k}">${l}</button>`).join('')}</div>
      <div class="sm muted" style="margin:18px 0 8px">Default match speed</div><div class="seg">${[['interactive', 'Interactive'], ['quick', 'Quick'], ['instant', 'Instant']].map(([k, l]) => `<button class="${S.prefs.speed === k ? 'on' : ''}" data-act="prefSpeed" data-v="${k}">${l}</button>`).join('')}</div>
      <div class="sm muted" style="margin:18px 0 8px">Smart Pause</div><div class="seg">${[['off', 'Off'], ['key', 'Key moments'], ['all', 'Plus advice']].map(([k, l]) => `<button class="${S.prefs.smartPause === k ? 'on' : ''}" data-act="prefSmart" data-v="${k}">${l}</button>`).join('')}</div>
      <p class="note">Smart Pause stops interactive matches at goals, red cards, injuries and half-time. Plus advice also stops for strong tactical tips.</p>
      ${hlSettings(S.prefs, ['prefHl', 'prefHlSpeed'])}
      ${c ? `<div class="h2">Career</div><div class="list"><button class="opt" data-act="saveNow">${icon('save')}<span class="grow">Save now</span></button><button class="opt" data-act="sheet" data-s="export">${icon('download')}<span class="grow">Export career</span></button><button class="opt" data-act="sheet" data-s="import">${icon('upload')}<span class="grow">Import career</span></button><button class="opt" data-act="toStart">${icon('back')}<span class="grow">Main menu</span></button></div>
      <p class="note">Slot ${S.slot} · Autosaves after every match.</p>` : ''}
      ${versionFooter()}`;
    case 'export': {
      const txt = Save.exportJSON(c);
      return `<h3>Export career</h3><p class="note" style="margin-top:0">Copy this text or download it as a file, and keep it somewhere safe.</p><textarea id="exp" readonly>${esc(txt)}</textarea><div class="row" style="gap:10px;margin-top:10px"><button class="btn ghost" data-act="copyExport">${icon('copy')} Copy</button><button class="btn ghost" data-act="downloadExport">${icon('download')} Download</button></div><p class="note">${(txt.length / 1024).toFixed(0)} KB</p>`;
    }
    case 'import': return `<h3>Import career</h3><label class="field"><span>Save file</span><input type="file" id="impfile" accept=".json,application/json"></label><label class="field"><span>Or paste save data</span><textarea id="imptext" placeholder="Paste exported text"></textarea></label>
      <label class="field"><span>Into slot</span><select id="impslot">${[1, 2, 3].map(n => `<option value="${n}" ${S.slot === n ? 'selected' : ''}>Slot ${n}</option>`).join('')}</select></label><button class="btn" style="margin-top:14px" data-act="doImport">Import</button>`;
    case 'help': return helpSheet(s.t, !!s.prev);
    case 'opp': return sheetOpp(S.career);
    case 'saves': return sheetSaves();
    case 'newSlot': return sheetNewSlot();
    case 'confirmDelete': return `<h3>Delete this save?</h3><p>This permanently removes the career in slot ${s.slot}.</p><div class="row" style="gap:10px"><button class="btn ghost" data-act="closeSheet">Cancel</button><button class="btn" data-act="doDelete" data-slot="${s.slot}">Delete</button></div>`;
    case 'subs': return matchAction.subSheet(S);
    case 'mtactics': return matchAction.tacticsSheet(S);
    case 'mspeed': return matchAction.speedSheet(S);
    case 'mplayer': return playerSheet(S);
    default: return '';
  }
}

function sheetPlayer(p) {
  const c = S.career; if (!p) return '';
  const mine = p.clubId === c.userClubId, acad = c.academy.includes(p.id), sc = mine || acad || c.scouted.includes(p.id);
  const [lo, hi] = potentialRange(p, sc, IF.benefit(club(), 'scouting')), st = statusOf(c, p.id), cl = club();
  const attrs = p.pos === 'GK' ? [['Goalkeeping', p.gk], ['Passing', p.attr.pas], ['Pace', p.attr.pac], ['Stamina', p.attr.sta]] : [['Attacking', p.attr.att], ['Defending', p.attr.def], ['Passing', p.attr.pas], ['Pace', p.attr.pac], ['Stamina', p.attr.sta]];
  const from = p.clubId ? C.clubById(c, p.clubId) : null;
  const price = askingPrice(p, c.world), open = WINDOW(c.round);
  let actions = '';
  const talk = N.talkFor(c, p.id), talkBtn = talk ? `<button class="btn" style="margin-top:14px" data-act="talk" data-id="${talk.id}">Continue talks (${KIND[talk.kind].toLowerCase()})</button>` : '';
  if (mine && p.loan) {
    actions = `<p class="note">On loan from ${esc(C.clubById(c, p.loan.from)?.name || '')} until ${p.loan.until === N.HALF_SEASON ? 'January' : 'the end of the season'}. You pay ${Math.round(p.loan.share * 100)}% of his wage.</p>
      <div class="grid2" style="margin-top:14px">${st.k !== 'xi' ? `<button class="btn ghost" data-act="toXI" data-id="${p.id}" ${available(p) ? '' : 'disabled'}>Start</button>` : `<button class="btn ghost" data-act="toBench" data-id="${p.id}">Bench</button>`}
      ${st.k !== 'sub' ? `<button class="btn ghost" data-act="toSubs" data-id="${p.id}" ${available(p) ? '' : 'disabled'}>Substitute</button>` : `<button class="btn ghost" data-act="toRes" data-id="${p.id}">Drop</button>`}</div>`;
  } else if (p.loan && p.loan.from === c.userClubId) {
    actions = `<p class="note">Your player, on loan at ${esc(from?.name || '')} until ${p.loan.until === N.HALF_SEASON ? 'January' : 'the end of the season'}. They pay ${Math.round(p.loan.share * 100)}% of his wage.</p>`;
  } else if (mine) {
    actions = `<div class="grid2" style="margin-top:14px">
      ${st.k !== 'xi' ? `<button class="btn ghost" data-act="toXI" data-id="${p.id}" ${available(p) ? '' : 'disabled'}>Start</button>` : `<button class="btn ghost" data-act="toBench" data-id="${p.id}">Bench</button>`}
      ${st.k !== 'sub' ? `<button class="btn ghost" data-act="toSubs" data-id="${p.id}" ${available(p) ? '' : 'disabled'}>Substitute</button>` : `<button class="btn ghost" data-act="toRes" data-id="${p.id}">Drop</button>`}
      <button class="btn ghost" data-act="captain" data-id="${p.id}" ${st.k === 'xi' && c.lineup.captain !== p.id ? '' : 'disabled'}>${c.lineup.captain === p.id ? 'Captain' : 'Make captain'}</button>
      <button class="btn ghost" data-act="list" data-id="${p.id}">${p.listed ? 'Unlist' : 'Transfer list'}</button>
      <button class="btn ghost" data-act="renew" data-id="${p.id}" ${talk || p.contract > c.season + 2 ? 'disabled' : ''}>Renew contract</button>
      <button class="btn ghost" data-act="sheet" data-s="loanDur" data-id="${p.id}" data-out="1" ${talk || !open || cl.squad.length <= MIN_SQUAD ? 'disabled' : ''}>Loan out</button></div>
      <button class="btn ghost" style="margin-top:10px" data-act="inviteBids" data-id="${p.id}" ${talk || !open || cl.squad.length <= MIN_SQUAD ? 'disabled' : ''}>Invite bids</button>
      ${talkBtn}
      <p class="note">${p.contract <= c.season ? `<span class="red">Contract expires this summer: he leaves on a free unless renewed.</span> ` : ''}${!open ? 'Bids and loans happen while the transfer window is open.' : ''}</p>`;
  } else if (acad) {
    actions = `<button class="btn" style="margin-top:14px" data-act="promote" data-id="${p.id}" ${cl.squad.length < MAX_SQUAD ? '' : 'disabled'}>Promote to first team</button>`;
  } else {
    const can = open && !talk && cl.squad.length < MAX_SQUAD;
    actions = `<div class="grid2" style="margin-top:14px"><button class="btn ghost" data-act="shortlist" data-id="${p.id}">${c.shortlist.includes(p.id) ? 'Remove from shortlist' : 'Shortlist'}</button><button class="btn ghost" data-act="scout" data-id="${p.id}" ${sc || c.scoutPoints < 1 ? 'disabled' : ''}>${sc ? 'Scouted' : 'Scout'}</button></div>
      ${talkBtn || `<div class="grid2" style="margin-top:10px"><button class="btn" data-act="offerBuy" data-id="${p.id}" ${can && !p.loan && willJoin(p, cl, c.world, joinMargin(c.rep ?? 40)) ? '' : 'disabled'}>${p.clubId ? 'Make offer' : 'Offer contract'}</button><button class="btn dark" data-act="sheet" data-s="loanDur" data-id="${p.id}" ${can && p.clubId && !p.loan ? '' : 'disabled'}>Ask to loan</button></div>`}
      <p class="note">${p.loan ? 'Currently on loan elsewhere.' : !willJoin(p, cl, c.world, joinMargin(c.rep ?? 40)) ? `${esc(p.name.split(' ')[0])} is not interested in a permanent move to a club at your level, but may consider a loan.` : !open ? 'The transfer window is closed.' : cl.squad.length >= MAX_SQUAD ? 'Squad is full (32).' : p.clubId ? `Asking price around ${fmtMoney(price)}. Clubs negotiate: offer less and see how they respond.` : 'Free agent: agree personal terms only.'}</p>`;
  }
  return `<h3><span>${esc(p.name)}</span><span class="ovr num" style="font-size:30px;width:auto">${p.ovr}</span></h3>
  <div class="row" style="margin:-8px 0 14px;flex-wrap:wrap">${posTag(p)}<span class="muted">${POS_LABEL[p.pos]} · Age ${p.age} · ${from ? esc(from.name) : acad ? 'Academy' : 'Free agent'}</span></div>
  ${attrs.map(([k, v]) => `<div class="attr"><span>${k}</span><div class="bar"><i class="${v >= 75 ? 'r' : ''}" style="width:${v}%"></i></div><b class="num">${v}</b></div>`).join('')}
  <div class="kv" style="margin-top:14px"><div><span>Potential</span><b>${lo === hi ? lo : `${lo}–${hi}`}</b></div><div><span>Value</span><b>${fmtMoney(p.value)}</b></div><div><span>Wage</span><b>${fmtMoney(p.wage)}/wk</b></div>
  <div><span>Fitness</span><b>${p.fitness}%</b></div><div><span>Morale</span><b>${Math.round(p.morale)}</b></div><div><span>Form</span><b>${p.form.toFixed(1)}</b></div>
  <div><span>Apps</span><b>${p.apps}</b></div><div><span>Goals</span><b>${p.goals}</b></div><div><span>Contract</span><b>S${p.contract}</b></div></div>
  ${!mine && p.clubId !== c.userClubId ? (f => f ? `<div class="h2" style="margin-top:16px">Fit for your side</div><div class="list"><div class="li"><div class="grow"><div class="t">${esc(f.text)}</div>${f.style ? `<div class="s ${f.style.tone === 'bad' ? 'red' : ''}">${esc(f.style.text)}</div>` : ''}</div></div></div>` : '')(fitFor(C.squad(c), c.tactics, p)) : ''}
  ${traitsOf(p).length ? `<div class="h2" style="margin-top:16px">Personality</div><div class="list">${traitsOf(p).map(k => `<div class="li"><div class="grow"><div class="t">${TRAITS[k].label}</div><div class="s">${TRAITS[k].desc}</div></div></div>`).join('')}</div>` : ''}
  ${mine ? playerReport(c, p) : ''}
  ${mine && (p.injury || p.suspended) ? (a => `<div class="unavcard"><b>${a.why}</b>: ${a.miss}.<div>${esc(a.backText)}.</div>${a.missing.length ? `<div class="sm">Misses: ${a.missing.map(x => esc(matchLabel(c, x))).join('; ')}</div>` : ''}</div>`)(absence(c, p)) : `${p.injury ? `<p class="red" style="font-weight:600">Injured: out for ${p.injury} match${p.injury > 1 ? 'es' : ''}.</p>` : ''}${p.suspended ? `<p class="red" style="font-weight:600">Suspended for ${p.suspended} match${p.suspended > 1 ? 'es' : ''}.</p>` : ''}`}
  ${actions}`;
}

function playerReport(c, p) {
  const role = R.squadRoles(C.squad(c), c.tactics.formation)[p.id], proj = R.projectedGrowth(p, club(), true), start = c.dev?.start?.[p.id];
  const log = (p.mlog || []).slice(0, 4);
  return `<div class="h2" style="margin-top:16px">Morale <small>${R.moraleLabel(p.morale)} · ${role}</small></div>
  <div class="list">${log.map(m => `<div class="li"><div class="grow sm" style="font-size:15px">${esc(m.why)}</div><span class="sm ${m.d < 0 ? 'red' : ''}" style="font-weight:700">${m.d > 0 ? '+' : ''}${m.d}</span></div>`).join('') || '<div class="li"><div class="grow sm muted">No recent changes.</div></div>'}</div>
  <div class="h2">Development</div><div class="kv"><div><span>Season start</span><b>${start ?? p.ovr}</b></div><div><span>Now</span><b>${p.ovr}</b></div><div><span>Summer (est.)</span><b class="${proj.delta < 0 ? 'red' : ''}">${proj.delta > 0 ? '+' : ''}${proj.delta}</b></div></div><p class="note">${esc(proj.note)}. Minutes factor ×${proj.playF.toFixed(2)} from ${p.apps} appearance${p.apps === 1 ? '' : 's'}.</p>`;
}
function sheetSlot(i) {
  const c = S.career, role = FORMATIONS[c.tactics.formation][i][0], cur = c.lineup.xi[i];
  const sq = C.squad(c).filter(available).map(p => ({ p, v: roleRating(p, role) * familiarity(p.pos, role) })).sort((a, b) => b.v - a.v);
  const opts = RUN_FOR[role] || [], cur0 = (c.tactics.runs || [])[i], run = runOf(role, cur0) ? cur0 : null;
  const runBlock = opts.length ? `<div class="sm muted" style="margin:2px 0 8px">Run</div><div class="seg runseg">${[null, ...opts].map(k => `<button class="${run === k ? 'on' : ''}" data-act="setRun" data-i="${i}" data-v="${k || ''}">${k ? RUNS[k].label : 'Default'}</button>`).join('')}</div>
    <p class="note" style="margin:6px 0 14px">${run ? esc(RUNS[run].desc) : 'No special instruction: he plays the role normally.'}</p><div class="sm muted" style="margin-bottom:8px">Player</div>` : '';
  return `<h3>${POS_LABEL[role]}</h3>${runBlock}<div class="list">${sq.map(({ p, v }) => { const st = statusOf(c, p.id); return `<button class="li" data-act="pickSlot" data-i="${i}" data-id="${p.id}">${posTag(p)}<div class="grow"><div class="t">${esc(p.name)}</div><div class="s">Fit ${p.fitness} · ${p.pos === role ? 'Natural position' : familiarity(p.pos, role) >= 0.85 ? 'Can play here' : 'Out of position'}${st.k === 'xi' ? ' · In XI' : st.k === 'sub' ? ' · Sub' : ''}</div></div><span class="ovr num">${Math.round(v)}</span>${cur === p.id ? `<span class="red">${icon('check')}</span>` : ''}</button>`; }).join('')}</div><p class="note">Numbers show each player's rating in this role.</p>`;
}

// ---------- actions ----------
const A = {
  go: d => { S.view = d.v; S.sheet = null; },
  finBack: () => { S.view = 'home'; },
  finTab: d => { (S.ui.fin ||= {}).tab = d.k; },
  finPeriod: d => { (S.ui.fin ||= {}).period = d.k; },
  finMatch: d => { (S.ui.fin ||= {}).mk = d.k; },
  finPrice: d => { // a price for one home match; back to the default when it matches it
    const cl = C.userClub(S.career), s = cl.supp, ref = MD.refPrice(cl), cur = MD.priceFor(cl, d.k);
    const p = Math.max(Math.ceil(ref * MD.PRICE_MIN), Math.min(Math.floor(ref * MD.PRICE_MAX), cur + +d.d));
    s.over ||= {}; if (p === s.price) delete s.over[d.k]; else s.over[d.k] = p;
    (S.ui.fin ||= {}).mk = d.k; autosave();
  },
  finPriceReset: d => { const s = C.userClub(S.career).supp; if (s.over) delete s.over[d.k]; autosave(); },
  finDefault: d => {
    const cl = C.userClub(S.career), s = cl.supp, ref = MD.refPrice(cl);
    const p = d.v != null ? +d.v : s.price + +d.d;
    s.price = Math.max(Math.ceil(ref * MD.PRICE_MIN), Math.min(Math.floor(ref * MD.PRICE_MAX), p));
    if (s.over) for (const k of Object.keys(s.over)) if (s.over[k] === s.price) delete s.over[k];
    autosave();
  },
  finST: d => { // season-ticket price, until sales close at the first match
    const cl = C.userClub(S.career), s = cl.supp; if (MD.stSold(S.career, cl)) return;
    const ref = MD.refPrice(cl) * MD.ST_GAMES;
    s.stp = Math.max(Math.ceil(ref * MD.PRICE_MIN / 5) * 5, Math.min(Math.floor(ref * MD.PRICE_MAX / 5) * 5, d.v != null ? +d.v : s.stp + 5 * +d.d));
    autosave();
  },
  commSign: d => { const c = S.career, cl = C.userClub(c); if (!CM.offersOpen(c, cl)) return; const x = CM.signOffer(c, cl, d.k, +d.i); if (x) { C.addNews(c, `${x.name} signed as ${CM.SLOT_LABEL[x.slot].toLowerCase()}: \u00a3${Math.round(x.g / 1000)}k a season${x.to > x.from ? ` for ${x.to - x.from + 1} seasons` : ''}.`, 'good'); toast(`${x.name} signed`); } autosave(); },
  menu: () => { S.sheet = { type: 'settings' }; },
  sheet: d => { S.sheet = { type: d.s, ...d }; },
  help: d => { const prev = S.sheet && S.sheet.type !== 'help' ? S.sheet : S.sheet?.prev; S.sheet = { type: 'help', t: d.t, prev }; },
  helpBack: () => { S.sheet = S.sheet?.prev || null; },
  shotMode: d => { const t = S.view === 'match' ? S.match : S.view === 'post' ? S.post : S.ui; t.shotMode = d.v; t.shotSel = null; if (S.match) S.match.dirty = true; },
  netSel: d => { const t = S.view === 'match' ? S.match : S.post; if (!t) return; t.netSel = t.netSel === d.id ? null : d.id; if (S.match) { S.match.dirty = true; S.match._plH = null; } },
  postNet: d => { if (S.post) { S.post.netSide = +d.v; S.post.netSel = null; } },
  shotSel: d => { const t = S.view === 'match' ? S.match : S.view === 'post' ? S.post : S.ui; if (!t) return; t.shotSel = t.shotSel === +d.id ? null : +d.id; if (S.match) S.match.dirty = true; },
  closeSheet: () => { if (S.view === 'match') matchAction.resume?.(S); S.sheet = null; },
  player: d => { S.sheet = { type: 'player', id: d.id }; },
  slot: d => { S.sheet = { type: 'slot', i: d.i }; },
  pickSlot: d => {
    const c = S.career, i = +d.i, xi = c.lineup.xi, j = xi.indexOf(d.id), prev = xi[i];
    if (j >= 0) { xi[j] = prev; } else { c.lineup.subs = c.lineup.subs.map(id => (id === d.id ? prev : id)).filter(Boolean); }
    xi[i] = d.id; S.sheet = null; autosave();
  },
  formation: d => {
    // Keep the same eleven, re-seated into the new shape (keeper first, then best fit per slot).
    const c = S.career, roles = FORMATIONS[d.f].map(r => r[0]), pool = c.lineup.xi.map(P).filter(Boolean), xi = new Array(11).fill(null);
    const order = roles.map((r, i) => i).sort((a, b) => (roles[a] === 'GK' ? -1 : roles[b] === 'GK' ? 1 : 0));
    for (const i of order) {
      let bi = -1, bv = -1;
      pool.forEach((p, j) => { const v = roleRating(p, roles[i]) * familiarity(p.pos, roles[i]); if (v > bv) { bv = v; bi = j; } });
      if (bi >= 0) xi[i] = pool.splice(bi, 1)[0].id;
    }
    const oldRoles = FORMATIONS[c.tactics.formation]?.map(r => r[0]) || [];
    // Runs belong to positions: keep one only where the same role sits in the same slot.
    c.tactics.runs = (c.tactics.runs || []).map((r, i) => (r && oldRoles[i] === roles[i] ? r : null));
    c.tactics.formation = d.f; c.lineup.xi = xi; C.ensureLineup(c); autosave();
  },
  setOpt: d => { S.career.tactics[d.k] = d.v; S.sheet = null; autosave(); },
  setRun: d => { const c = S.career, runs = (c.tactics.runs || []).slice(0, 11); while (runs.length < 11) runs.push(null); runs[+d.i] = d.v || null; c.tactics.runs = runs; autosave(); },
  customForm: () => {
    const c = S.career;
    if (c.tactics.formation === CUSTOM) return;
    if (!c.customFormation) { c.customFormation = FORMATIONS[c.tactics.formation].map(s => [...s]); c.customFrom = c.tactics.formation; }
    setCustomFormation(c.customFormation);
    A.formation({ f: CUSTOM });
    if (!c.customSeen) { c.customSeen = true; toast('Drag players to move them within their area'); }
  },
  customReset: () => { const c = S.career, from = c.customFrom || '4-3-3'; c.customFormation = FORMATIONS[from].map(s => [...s]); setCustomFormation(c.customFormation); c.tactics.runs = []; autosave(); },
  setTrain: d => { S.career.training[d.k] = d.v; if (d.k === 'focus') S.sheet = null; autosave(); },
  autoPick: () => { C.autoPick(S.career); toast('Strongest available XI selected'); autosave(); },
  rotate: () => {
    const c = S.career, roles = FORMATIONS[c.tactics.formation]; let n = 0;
    c.lineup.xi = c.lineup.xi.map((id, i) => {
      const p = P(id); if (!p || p.fitness >= 80) return id;
      const role = roles[i][0], cands = C.squad(c).filter(q => available(q) && !c.lineup.xi.includes(q.id) && q.fitness >= 88).sort((a, b) => roleRating(b, role) * familiarity(b.pos, role) - roleRating(a, role) * familiarity(a.pos, role));
      const alt = cands[0]; if (!alt || roleRating(alt, role) * familiarity(alt.pos, role) < roleRating(p, role) * familiarity(p.pos, role) - 9) return id;
      n++; c.lineup.subs = c.lineup.subs.filter(x => x !== alt.id); if (c.lineup.subs.length < 7) c.lineup.subs.push(id); return alt.id;
    });
    toast(n ? `Rested ${n} tired player${n > 1 ? 's' : ''}` : 'No suitable fresh replacements'); autosave();
  },
  toXI: d => {
    const c = S.career, p = P(d.id), roles = FORMATIONS[c.tactics.formation];
    let best = -1, bv = -1e9;
    roles.forEach(([role], i) => { const cur = P(c.lineup.xi[i]); const gain = roleRating(p, role) * familiarity(p.pos, role) - (cur ? roleRating(cur, role) * familiarity(cur.pos, role) : 0); if (gain > bv) { bv = gain; best = i; } });
    S.sheet = { type: 'slot', i: best }; A.pickSlot({ i: best, id: d.id }); S.sheet = null; toast(`${p.name} starts as ${roles[best][0]}`);
  },
  toBench: d => { const c = S.career, i = c.lineup.xi.indexOf(d.id); c.lineup.xi[i] = null; if (c.lineup.subs.length >= 7) c.lineup.subs.pop(); c.lineup.subs.push(d.id); C.ensureLineup(c); S.sheet = null; autosave(); },
  toSubs: d => { const c = S.career; c.lineup.xi = c.lineup.xi.map(id => (id === d.id ? null : id)); if (c.lineup.subs.length >= 7) c.lineup.subs.pop(); c.lineup.subs.push(d.id); C.ensureLineup(c); S.sheet = null; autosave(); },
  toRes: d => { const c = S.career; c.lineup.subs = c.lineup.subs.filter(id => id !== d.id); S.sheet = null; autosave(); },
  captain: d => { S.career.lineup.captain = d.id; autosave(); },
  list: d => { const p = P(d.id); p.listed = !p.listed; toast(p.listed ? 'Transfer listed: clubs may bid during windows' : 'Removed from transfer list'); autosave(); },
  offerBuy: d => talkOpen(N.openBuy(S.career, d.id)),
  loanIn: d => talkOpen(N.openLoan(S.career, d.id, d.dur)),
  loanOut: d => talkOpen(N.openLoanOut(S.career, d.id, d.dur)),
  renew: d => talkOpen(N.openRenew(S.career, d.id)),
  inviteBids: d => talkOpen(N.inviteBids(S.career, d.id)),
  talk: d => { S.sheet = { type: 'talk', id: d.id }; },
  talkAccept: d => talkAct(d.id, 'accept'),
  talkWalk: d => talkAct(d.id, 'walk'),
  talkSubmit: d => {
    const g = id => document.getElementById(id), o = {};
    if (g('nfee')) o.fee = Math.max(0, +g('nfee').value || 0) * 1e3;
    if (g('nwage')) o.wage = Math.max(0, +g('nwage').value || 0);
    if (g('nyears')) o.years = +g('nyears').value;
    if (g('nshare')) o.share = +g('nshare').value;
    if (!g('nyears')) { const t = S.career.talks.find(x => x.id === d.id); o.years = t?.years; }
    talkAct(d.id, 'offer', o);
  },
  shortlist: d => { const c = S.career; c.shortlist = c.shortlist.includes(d.id) ? c.shortlist.filter(x => x !== d.id) : [...c.shortlist, d.id]; autosave(); },
  scout: d => { const c = S.career; if (c.scoutPoints < 1 || c.scouted.includes(d.id)) return; c.scoutPoints -= 1; c.scouted.push(d.id); toast(`Scout report: potential ${P(d.id).potential}`); autosave(); },
  promote: d => { const c = S.career, p = P(d.id), cl = club(); if (cl.squad.length >= MAX_SQUAD) return; c.academy = c.academy.filter(x => x !== p.id); p.academyOf = null; p.clubId = cl.id; cl.squad.push(p.id); C.addNews(c, `${p.name} promoted from the academy.`, 'good'); S.sheet = null; toast(`${p.name} joins the first team`); autosave(); },
  invest: d => { // start a building project: a facility upgrade, or a stadium expansion option (d.i)
    const c = S.career, cl = club(), opt = d.k === 'stadium' ? IF.expansionOptions(cl)[+d.i] : null;
    if (ST.restricted(c)) return toast('No new building work under financial restrictions');
    const p = IF.startProject(c.world, cl, d.k, opt);
    if (p.error) return toast(p.error);
    cl.budget = Math.max(0, cl.budget - p.cost);
    C.addNews(c, `Building work starts: ${d.k === 'stadium' ? `${p.label.toLowerCase()} taking capacity to ${p.to.toLocaleString('en-GB')}` : `${IF.FAC[d.k].label.toLowerCase()} to level ${p.to}`}, ready in ${p.weeks} weeks (${fmtMoney(p.cost)}).`, 'good');
    toast('Building work started'); autosave();
  },
  budgetMove: () => { // move money between the transfer and wage budgets (strategy.js)
    const c = S.career, ui = (S.ui.fin ||= {}), m = ST.reallocate(c, ui.move || 0); ui.move = 0;
    if (!m) return toast('Nothing to move');
    C.addNews(c, `Budgets changed: ${m.weekly > 0 ? `${fmtMoney(m.weekly)}/wk more for wages, ${fmtMoney(-m.transfer)} less for transfers` : `${fmtMoney(m.transfer)} more for transfers, ${fmtMoney(-m.weekly)}/wk less for wages`}.`);
    toast('Budgets updated'); autosave();
  },
  loanYrs: d => { (S.ui.fin ||= {}).loanYrs = +d.v; },
  loanTake: d => {
    const c = S.career, L = ST.borrow(c, +d.v, +d.y);
    if (L.error) return toast(L.error);
    C.addNews(c, `Loan agreed: ${fmtMoney(L.amount)} at ${(L.rate * 100).toFixed(1)}% over ${L.years} seasons, ${fmtMoney(L.pay)} a month.`);
    toast('Loan agreed'); autosave();
  },
  loanRepay: () => {
    const c = S.career, r = ST.repayLoan(c);
    if (r.error) return toast(r.error);
    C.addNews(c, `Loan repaid early, saving ${fmtMoney(r.saved)} in interest.`, 'good'); toast('Loan repaid'); autosave();
  },
  postTab: d => { S.post.tab = d.k; },
  whatIf: async () => {
    const p = S.post; if (!p || p.wiBusy || p.whatif) return;
    const D = WI.decisions(p.result.userActions || []).slice(0, 3), out = [];
    p.wiBusy = true; p.wiDone = 0; render();
    for (const d of D) { await new Promise(r => setTimeout(r, 30)); out.push(WI.whatIf(p.cfgJson, p.u, p.result.userActions, d, 10)); p.wiDone = out.length; if (S.post === p) render(); }
    p.whatif = out; p.wiBusy = false; if (S.post === p) render();
  },
  postDone: () => { S.post = null; S.view = 'home'; },
  reloadApp: () => { location.reload(); },
  playMenu: () => { if (S.busy) return; S.sheet = { type: 'play' }; },
  play: d => { if (S.busy) return; S.prefs.speed = d.mode; Save.setPref('speed', d.mode); S.sheet = null; startMatch(S, d.mode); },
  advance: async () => { if (S.busy) return; S.busy = true; try { C.processRound(S.career, null); await autosave(); } finally { S.busy = false; } },
  endSeason: async () => { if (S.busy) return; S.busy = true; try { const r = C.endSeason(S.career); if (r?.review) { S.ui.review = r.review.season; S.view = 'review'; } await autosave(); } finally { S.busy = false; } },
  review: d => { S.ui.review = +d.s; S.view = 'review'; S.sheet = null; },
  evChoose: async d => { const r = EV.chooseEvent(S.career, d.k); if (r.error) return toast(r.error); toast(r.text); await autosave(); },
  takeJob: async d => { const c = S.career, r = C.takeJob(c, d.id); if (!r.ok) return toast(r.reason); S.sheet = null; S.view = 'home'; toast(`Welcome to ${r.club.name}`); await autosave(); },
  boardReq: d => {
    const c = S.career, cl = club(), x = reqCtx(c), off = B.requestOffer(d.k, cl, x.facility);
    const r = B.makeRequest(c, d.k, x);
    if (r.blocked) return toast(r.text);
    if (r.ok) {
      if (d.k === 'budget') cl.budget += off.amount;
      if (d.k === 'wages') { cl.wageBudget = (cl.wageBudget || 0) + off.amount; cl.wageBoost = +((cl.wageBoost || 0) + 0.1).toFixed(2); }
      if (d.k === 'facility' && off) IF.startProject(c.world, cl, off.k, null, true); // the board pays; it still takes time to build
      if (r.rep) c.rep = Math.max(1, +(c.rep + r.rep).toFixed(1));
    }
    C.addNews(c, `Board request (${B.REQUESTS[d.k].label.toLowerCase()}): ${r.ok ? 'granted' : 'refused'}.`, r.ok ? 'good' : 'bad');
    toast(r.ok ? 'Request granted' : 'Request refused'); autosave();
  },
  reviewDone: () => { const c = S.career; S.view = 'home'; if (!c.sacked && S.ui.review === c.season - 1 && c.round === 0) toast(`Welcome to season ${c.season}`); },
  tfTab: d => { S.ui.tf.tab = d.k; }, sqTab: d => { S.ui.squadTab = d.k; }, tfPos: d => { S.ui.tf.pos = d.p; },
  lgTab: d => { S.ui.lg.tab = d.k; S.ui.lg.cupRound = null; }, cupRound: d => { S.ui.lg.cupRound = +d.i; }, lgDiv: d => { S.ui.lg.div = +d.d; }, lgRound: d => { S.ui.lg.round = Math.max(0, Math.min(37, +d.r)); },
  theme: d => { S.prefs.theme = d.v; applyTheme(); Save.setPref('theme', d.v); },
  saveNow: async () => { await autosave(); toast('Career saved'); },
  copyExport: async () => { try { await navigator.clipboard.writeText(Save.exportJSON(S.career)); toast('Copied to clipboard'); } catch { const t = document.getElementById('exp'); t.select(); toast('Select all and copy the text'); } },
  downloadExport: () => {
    try { const url = URL.createObjectURL(new Blob([Save.exportJSON(S.career)], { type: 'application/json' })); const a = document.createElement('a'); a.href = url; a.download = `bg27-club-xi-${club().short}-S${S.career.season}.json`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000); toast('Download started'); }
    catch { toast('Downloads are blocked here: use Copy instead'); }
  },
  doImport: async () => {
    const f = document.getElementById('impfile')?.files?.[0], txt = document.getElementById('imptext')?.value?.trim(), slot = +document.getElementById('impslot').value;
    try {
      const data = Save.importJSON(f ? await f.text() : txt);
      S.career = data; S.slot = slot; C.restoreRuntime(data); await autosave();
      S.view = 'home'; S.sheet = null; toast('Career imported');
    } catch (e) { toast(`Import failed: ${e.message}`); }
  },
  newMenu: () => { const free = (S.slotsMeta || []).find(s => !s.meta); if (free) A.newCareer({ slot: free.slot }); else S.sheet = { type: 'newSlot' }; },
  prefSpeed: d => { S.prefs.speed = d.v; Save.setPref('speed', d.v); },
  prefSmart: d => { S.prefs.smartPause = d.v; Save.setPref('smartPause', d.v); },
  prefHl: d => { S.prefs.highlights = d.v; Save.setPref('highlights', d.v); },
  prefHlSpeed: d => { S.prefs.hlSpeed = d.v; Save.setPref('hlSpeed', d.v); },
  newCareer: d => { S.sheet = null; S.slot = +d.slot; const seed = randSeed(); S.newc = { seed, manager: 'The Gaffer', world: C.previewWorld(seed), club: null }; },
  cancelNew: () => { S.newc = null; },
  seedToggle: () => { S.newc.manager = document.getElementById('mgr').value; S.newc.seedOpen = true; },
  reseed: () => { const seed = randSeed(); S.newc.manager = document.getElementById('mgr').value; S.newc.seed = seed; S.newc.world = C.previewWorld(seed); S.newc.club = null; },
  applySeed: () => { const seed = document.getElementById('seed').value.trim() || randSeed(); S.newc.manager = document.getElementById('mgr').value; S.newc.seed = seed; S.newc.world = C.previewWorld(seed); S.newc.club = null; },
  ncPick: d => { S.newc.manager = document.getElementById('mgr').value; S.newc.club = d.id; },
  startCareer: async () => {
    const n = S.newc; if (!n.club || n.world.clubs.find(x => x.id === n.club)?.division !== C.START_DIV) return;
    const mgr = (document.getElementById('mgr').value || 'The Gaffer').trim().slice(0, 24);
    const world = C.previewWorld(n.seed); // fresh copy so the preview is untouched
    S.career = C.newCareer(world, n.club, mgr); C.restoreRuntime(S.career); S.newc = null; S.view = 'home'; await autosave();
  },
  loadSlot: async d => { const data = await Save.loadSlot(+d.slot); if (!data) return toast('Save not found'); S.career = data; S.slot = +d.slot; C.restoreRuntime(data); S.view = 'home'; S.sheet = null; },
  askDelete: d => { S.sheet = { type: 'confirmDelete', slot: d.slot }; },
  doDelete: async d => { await Save.deleteSlot(+d.slot); await refreshSlots(); S.sheet = S.slotsMeta.some(x => x.meta) ? { type: 'saves' } : null; },
  toStart: async () => { await autosave(); S.career = null; S.view = 'start'; S.sheet = null; await refreshSlots(); },
};
function talkOpen(r) {
  if (r.reason) { toast(r.reason); return; }
  S.sheet = { type: 'talk', id: r.talk.id }; autosave();
}
function talkAct(id, action, offer) {
  const c = S.career, t = c.talks.find(x => x.id === id);
  const years = action === 'accept' && t?.stage === 'terms' ? { years: t.years } : {};
  const r = N.respond(c, id, action, { ...years, ...offer });
  if (r.message) toast(r.message);
  if (r.done || action === 'walk') C.ensureLineup(c);
  autosave();
}
const randSeed = () => Math.random().toString(36).slice(2, 8).toUpperCase();
async function refreshSlots() { S.slotsMeta = await Save.listSlots(); }

// ---------- custom formation: drag players within their area ----------
let drag = null, dragEnded = 0;
document.addEventListener('pointerdown', e => {
  const g = e.target.closest('.pitch.custom g.pm'); if (!g || g.classList.contains('gk')) return;
  const svg = g.ownerSVGElement, i = +g.dataset.i, c = S.career, slot = c.customFormation?.[i]; if (!slot) return;
  drag = { g, svg, i, zone: ZONE_OF[slot[0]], x0: e.clientX, y0: e.clientY, from: slot, moved: false, to: slot };
  g.setPointerCapture?.(e.pointerId);
});
document.addEventListener('pointermove', e => {
  if (!drag) return;
  if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 6) return;
  drag.moved = true; e.preventDefault();
  const pt = drag.svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
  const q = pt.matrixTransform(drag.svg.getScreenCTM().inverse());
  const to = placeIn(drag.zone, (q.x - 22) / 256, (386 - q.y) / 380);
  const clash = S.career.customFormation.some((s, j) => j !== drag.i && Math.hypot((s[1] - to[1]) * 0.75, s[2] - to[2]) < 0.085);
  drag.to = clash ? drag.to : to;
  const [, x, y] = drag.to, [, fx, fy] = drag.from;
  drag.g.setAttribute('transform', `translate(${(PX(x) - PX(fx)).toFixed(1)} ${(PY(y) - PY(fy)).toFixed(1)})`);
  drag.g.classList.add('dragging'); drag.svg.closest('.pitch').classList.add('dragging');
  const rl = drag.g.querySelector('text.rl'); if (rl) rl.textContent = drag.to[0];
}, { passive: false });
document.addEventListener('pointerup', () => {
  if (!drag) return;
  const d = drag; drag = null;
  if (!d.moved) return;
  dragEnded = Date.now();
  const c = S.career, before = c.customFormation[d.i][0];
  c.customFormation[d.i] = d.to; setCustomFormation(c.customFormation);
  if (before !== d.to[0]) {
    if (c.tactics.runs?.[d.i] && !runOf(d.to[0], c.tactics.runs[d.i])) c.tactics.runs[d.i] = null;
    toast(`Now playing as ${POS_LABEL[d.to[0]]} · ${formationLabel(CUSTOM)}`);
  }
  autosave(); render();
});
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  if (Date.now() - dragEnded < 400 && el.closest('.pitch.custom')) return; // the click that ends a drag
  if (el.dataset.act === 'closeSheet' && e.target.closest('[data-stop]') && e.target.closest('[data-stop]') !== el) return;
  if (el.disabled) return;
  const fn = A[el.dataset.act] || matchAction[el.dataset.act];
  if (!fn) return;
  e.preventDefault();
  await fn({ ...el.dataset }, el);
  render();
});
document.addEventListener('change', e => {
  const k = e.target.dataset.change; if (!k) return;
  const tf = S.ui.tf;
  if (k === 'budgetSlide') (S.ui.fin ||= {}).move = +e.target.value;
  if (k === 'loanAmt') (S.ui.fin ||= {}).loanAmt = +e.target.value;
  if (k === 'tfSort') tf.sort = e.target.value; if (k === 'tfAge') tf.maxAge = +e.target.value; if (k === 'tfPrice') tf.maxPrice = +e.target.value;
  render();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && S.sheet) { A.closeSheet(); render(); } });

(async function boot() {
  S.prefs.theme = await Save.getPref('theme', 'auto'); S.prefs.speed = await Save.getPref('speed', 'interactive'); S.prefs.smartPause = await Save.getPref('smartPause', 'key'); S.prefs.highlights = await Save.getPref('highlights', 'key'); S.prefs.hlSpeed = await Save.getPref('hlSpeed', 'normal');
  applyTheme();
  await refreshSlots();
  render();
  checkVersion();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkVersion(); });
})();
