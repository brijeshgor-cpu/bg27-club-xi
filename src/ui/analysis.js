// Tactical analysis views shared by the live Stats tab and the post-match Analysis tab.
// Rendering only: the numbers come from core/analysis.js.
import { phases, impacts, zones, keyMoments, bestSpells, halves, setupLabel, changeWords } from '../core/analysis.js';
import { commentary } from '../core/engine.js';
import { esc } from './util.js';

const SHOT = new Set(['goal', 'save', 'miss', 'block']);
const OUTCOME = { goal: 'goal', save: 'saved', miss: 'off target', block: 'blocked' };
const fx = v => v.toFixed(2);

/** Shot map: every shot where it was taken, sized by xG. Your side attacks to the right. */
export function shotMapSvg(events, u, sel) {
  const W = 450, H = 290, P = 8, fw = W - P * 2, fh = H - P * 2, X = x => P + x * fw, Y = y => P + y * fh;
  const shots = events.filter(e => SHOT.has(e.type) && e.x != null).sort((a, b) => b.xg - a.xg);
  const lines = `<rect x="${P}" y="${P}" width="${fw}" height="${fh}" rx="3"/><line x1="${X(0.5)}" x2="${X(0.5)}" y1="${P}" y2="${P + fh}"/><circle cx="${X(0.5)}" cy="${Y(0.5)}" r="${fh * 0.16}"/>
    ${[0, 1].map(s => `<rect x="${s ? X(0.84) : X(0)}" y="${Y(0.22)}" width="${fw * 0.16}" height="${fh * 0.56}"/><rect x="${s ? X(0.945) : X(0)}" y="${Y(0.38)}" width="${fw * 0.055}" height="${fh * 0.24}"/>`).join('')}`;
  const dots = shots.map(e => {
    const me = e.side === u, px = me ? e.y : 1 - e.y, py = me ? e.x : 1 - e.x, r = 3.5 + Math.sqrt(e.xg) * 11;
    return `<g class="shot ${me ? 'me' : 'op'} ${e.type}${sel === e.id ? ' sel' : ''}" data-act="shotSel" data-id="${e.id}"><circle cx="${X(px).toFixed(1)}" cy="${Y(py).toFixed(1)}" r="${(r + 6).toFixed(1)}" fill="transparent" stroke="none"/><circle cx="${X(px).toFixed(1)}" cy="${Y(py).toFixed(1)}" r="${r.toFixed(1)}" class="dot"/></g>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="shotmap" role="img" aria-label="Shot map">${lines.replace(/<(rect|line|circle)/g, '<$1 class="pl"')}${dots}</svg>`;
}
export function shotMapBlock(events, u, names, sel) {
  const e = sel != null && events.find(x => x.id === sel);
  const tot = s => events.filter(x => x.side === s && SHOT.has(x.type));
  const detail = e ? `<b>${e.min}'</b> ${esc(e.name)} (${esc(names[e.side])}) · ${fx(e.xg)} xG · ${OUTCOME[e.type]}${e.pen ? ' · penalty' : ''}${e.type === 'goal' && e.name2 ? ` · assist ${esc(e.name2)}` : ''}${e.type === 'save' && e.gk ? ` by ${esc(e.gk)}` : ''}`
    : '<span class="muted">Tap a shot for details. Bigger circles are better chances.</span>';
  return `<div class="smhead"><span class="op">← ${esc(names[1 - u])} · ${tot(1 - u).length} shots</span><span class="me">${esc(names[u])} · ${tot(u).length} shots →</span></div>
    ${shotMapSvg(events, u, sel)}<div class="smdetail sm">${detail}</div>
    <div class="smleg sm muted"><span><i class="k goal"></i>Goal</span><span><i class="k save"></i>Saved</span><span><i class="k miss"></i>Off target</span><span><i class="k block"></i>Blocked</span></div>`;
}

/** Attacking zones for both sides. lanes: per side, attack-channel counts (or null when not known). */
export function zonesHtml(events, lanes, u, names) {
  const block = s => {
    const z = zones(events, s, lanes?.[s]), totX = Object.values(z).reduce((t, c) => t + c.xg, 0) || 1;
    return `<div class="zone ${s === u ? 'me' : ''}"><div class="mrow"><b>${esc(names[s])}</b></div>
      <div class="zgrid">${['left', 'centre', 'right'].map(k => { const c = z[k], lv = Math.min(3, Math.floor(c.xg / totX * 4)); return `<div class="zc l${lv}"><span class="zl">${k[0].toUpperCase() + k.slice(1)}</span><b class="num">${c.share == null ? `${fx(c.xg)}` : `${Math.round(c.share * 100)}%`}</b><span class="sm">${c.share == null ? 'xG' : 'of attacks'}</span><span class="sm muted">${c.shots} shot${c.shots === 1 ? '' : 's'} · ${fx(c.xg)} xG${c.goals ? ` · ${c.goals} goal${c.goals > 1 ? 's' : ''}` : ''}</span></div>`; }).join('')}</div></div>`;
  };
  return `${block(u)}${block(1 - u)}<p class="note">Left and right are from each side's attacking direction. Shot channels come from where the engine placed each shot; the channel of attacks that did not end in a shot follows each side's width setting.</p>`;
}

/** Tactical phases for side u, with the effect of each change. */
export function phasesHtml(events, log, u, start, upTo, names, opts = {}) {
  const ph = phases(events, log, u, start, upTo), imp = impacts(ph, u, names);
  if (ph.length < 2 && opts.hideEmpty) return '';
  const phase = p => `<div class="phase"><div class="mrow"><b>${p.from}'–${p.to}'</b><span class="sm muted">${esc(setupLabel(p.tactics))}</span></div>
    <div class="pstats sm"><span>xG <b class="num">${fx(p.xf)}</b>–<b class="num">${fx(p.xa)}</b></span><span>Shots <b class="num">${p.sf}</b>–<b class="num">${p.sa}</b></span>${p.poss != null ? `<span>Possession <b class="num">${p.poss}%</b></span>` : ''}<span>Goals <b class="num">${p.gf}</b>–<b class="num">${p.ga}</b></span></div></div>`;
  const change = i => `<div class="pchange"><div class="mrow"><b>${i.at}' ${esc(i.changes.map(changeWords).join(' · '))}</b><span class="vchip ${i.verdict === 'Better spell since' ? 'up' : i.verdict === 'Worse spell since' ? 'down' : ''}">${i.verdict}</span></div>
    <p class="sm">Per 90 minutes: xG for ${fx(i.xfB)} → <b>${fx(i.xfA)}</b>, against ${fx(i.xaB)} → <b>${fx(i.xaA)}</b>.${i.expDelta != null ? ` The model expected ${i.expDelta >= 0 ? '+' : ''}${fx(i.expDelta)} net xG per 90; it went ${i.delta >= 0 ? '+' : ''}${fx(i.delta)}.` : ''}</p>
    ${i.caveats.length ? `<p class="sm muted">Bear in mind: ${esc(i.caveats.join('; '))}.</p>` : ''}</div>`;
  let html = phase(ph[0]);
  imp.forEach((i, k) => { html += change(i) + phase(ph[k + 1]); });
  return `<div class="phases">${html}</div>${ph.length < 2 ? `<p class="sm muted">${opts.live ? 'No changes yet. Each change you make starts a new phase here, so you can see what it did.' : 'No changes were made.'}</p>` : '<p class="note">Before and after describes how each spell went. The other side\'s changes and the scoreline also move it, so the model\'s expectation is the better guide to what a change does.</p>'}`;
}

/** Changes the other side made, briefly. */
export function oppChangesHtml(events, log, u, oppStart, names) {
  const o = 1 - u, imp = impacts(phases(events, log, o, oppStart, 90), o, names);
  if (!imp.length) return `<p class="sm muted">${esc(names[o])} made no changes.</p>`;
  return `<div class="list">${imp.map(i => `<div class="li"><span class="m num">${i.at}'</span><div class="grow"><div class="t">${esc(i.changes.map(changeWords).join(' · '))}</div><div class="s">Their xG per 90 ${fx(i.xfB)} → ${fx(i.xfA)}, yours ${fx(i.xaB)} → ${fx(i.xaA)}</div></div></div>`).join('')}</div>`;
}

export function keyMomentsHtml(events, u, names) {
  const k = keyMoments(events);
  if (!k.length) return '<p class="sm muted">No goals or big chances.</p>';
  const txt = ({ e, kind }) => kind === 'goal' || kind === 'red' ? commentary(e, names) : kind === 'save' ? `Big chance for ${e.name}, saved${e.gk ? ` by ${e.gk}` : ''}.` : `Big chance missed: ${e.name} ${e.type === 'block' ? 'is blocked' : 'misses'}.`;
  return `<div class="feed">${k.map(m => `<div class="ev ${m.kind === 'goal' ? 'goal' : ''}"><span class="m">${m.e.min}'</span><span class="evi ${m.e.type}${m.e.side === u ? ' me' : ''}"></span><span class="grow">${esc(txt(m))}${SHOT.has(m.e.type) && !txt(m).includes('xG') ? ` <span class="xgv">${fx(m.e.xg)} xG</span>` : ''}</span></div>`).join('')}</div>`;
}

export function spellsHtml(events, log, u, names) {
  const b = bestSpells(events, log), mine = b[u], theirs = b[1 - u];
  const line = (s, n) => (s.v > 0.08 ? `${s.from}'–${s.to}'` : 'None');
  return `<div class="spells"><div><span class="sm muted">${esc(names[u])} best spell</span><b>${line(mine)}</b></div><div><span class="sm muted">${esc(names[1 - u])} best spell</span><b>${line(theirs)}</b></div></div>`;
}

export function halvesHtml(events, log, u, names) {
  const h = halves(events, log, u);
  const row = (l, f) => `<tr><td>${l}</td><td class="num">${f(h[0])}</td><td class="num">${f(h[1])}</td></tr>`;
  return `<table class="halves"><thead><tr><th></th><th>1st half</th><th>2nd half</th></tr></thead><tbody>
    ${row('Goals', x => `${x.gf}–${x.ga}`)}${row('xG', x => `${fx(x.xf)}–${fx(x.xa)}`)}${row('Shots', x => `${x.sf}–${x.sa}`)}${row(`Possession (${esc(names[u])})`, x => (x.poss == null ? '–' : `${x.poss}%`))}</tbody></table>`;
}
