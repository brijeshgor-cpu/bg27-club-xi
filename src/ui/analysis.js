// Tactical analysis views shared by the live Stats tab and the post-match Analysis tab.
// Rendering only: the numbers come from core/analysis.js.
import { phases, impacts, zones, keyMoments, bestSpells, halves, setupLabel, changeWords, heatGrid, chanceNetwork } from '../core/analysis.js';
import { seasonBook, bookShots, partnerships } from '../core/shotbook.js';
import { commentary } from '../core/engine.js';
import { esc } from './util.js';

const SHOT = new Set(['goal', 'save', 'miss', 'block']);
const OUTCOME = { goal: 'goal', save: 'saved', miss: 'off target', block: 'blocked' };
const fx = v => v.toFixed(2);

/** Shot map: every shot where it was taken, sized by xG. Your side attacks to the right. */
export function shotMapSvg(events, u, sel, mode = 'dots') {
  const W = 450, H = 290, P = 8, fw = W - P * 2, fh = H - P * 2, X = x => P + x * fw, Y = y => P + y * fh;
  const shots = events.filter(e => SHOT.has(e.type) && e.x != null).sort((a, b) => b.xg - a.xg);
  const lines = `<rect x="${P}" y="${P}" width="${fw}" height="${fh}" rx="3"/><line x1="${X(0.5)}" x2="${X(0.5)}" y1="${P}" y2="${P + fh}"/><circle cx="${X(0.5)}" cy="${Y(0.5)}" r="${fh * 0.16}"/>
    ${[0, 1].map(s => `<rect x="${s ? X(0.84) : X(0)}" y="${Y(0.22)}" width="${fw * 0.16}" height="${fh * 0.56}"/><rect x="${s ? X(0.945) : X(0)}" y="${Y(0.38)}" width="${fw * 0.055}" height="${fh * 0.24}"/>`).join('')}`;
  let heat = '';
  if (mode === 'heat') {
    const g = heatGrid(shots.map(e => ({ x: e.x, y: e.y, xg: e.xg, mine: e.side === u }))), max = Math.max(1e-9, ...g.mine, ...g.theirs), cw = fw / g.cols, ch = fh / g.rows;
    for (const [arr, cls] of [[g.mine, 'hm'], [g.theirs, 'ho']]) for (let k = 0; k < arr.length; k++) {
      const v = arr[k] / max; if (v < 0.04) continue;
      heat += `<rect x="${(P + (k % g.cols) * cw).toFixed(1)}" y="${(P + Math.floor(k / g.cols) * ch).toFixed(1)}" width="${(cw + 0.4).toFixed(1)}" height="${(ch + 0.4).toFixed(1)}" class="${cls}" opacity="${(Math.pow(v, 0.7) * 0.85).toFixed(2)}"/>`;
    }
  }
  const dots = shots.filter(e => mode !== 'heat' || e.type === 'goal').map(e => {
    const me = e.side === u, px = me ? e.y : 1 - e.y, py = me ? e.x : 1 - e.x, r = mode === 'heat' ? 4.5 : 3.5 + Math.sqrt(e.xg) * 11;
    return `<g class="shot ${me ? 'me' : 'op'} ${e.type}${sel === e.id ? ' sel' : ''}" data-act="shotSel" data-id="${e.id}"><circle cx="${X(px).toFixed(1)}" cy="${Y(py).toFixed(1)}" r="${(r + 6).toFixed(1)}" fill="transparent" stroke="none"/><circle cx="${X(px).toFixed(1)}" cy="${Y(py).toFixed(1)}" r="${r.toFixed(1)}" class="dot"/></g>`;
  }).join('');
  const pl = lines.replace(/<(rect|line|circle)/g, '<$1 class="pl"');
  return `<svg viewBox="0 0 ${W} ${H}" class="shotmap ${mode}" role="img" aria-label="${mode === 'heat' ? 'Shot heatmap' : 'Shot map'}"><defs><filter id="hblur" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="4"/></filter></defs>${pl}<g filter="url(#hblur)">${heat}</g>${dots}</svg>`;
}
const modeSeg = mode => `<div class="seg mini">${[['dots', 'Shots'], ['heat', 'Heatmap']].map(([k, l]) => `<button class="${mode === k ? 'on' : ''}" data-act="shotMode" data-v="${k}">${l}</button>`).join('')}</div>`;
export function shotMapBlock(events, u, names, sel, mode = 'dots') {
  const e = sel != null && events.find(x => x.id === sel);
  const tot = s => events.filter(x => x.side === s && SHOT.has(x.type));
  const detail = e ? `<b>${e.min}'</b> ${esc(e.name)} (${esc(names[e.side])}) · ${fx(e.xg)} xG · ${OUTCOME[e.type]}${e.pen ? ' · penalty' : ''}${e.type === 'goal' && e.name2 ? ` · assist ${esc(e.name2)}` : ''}${e.type === 'save' && e.gk ? ` by ${esc(e.gk)}` : ''}`
    : mode === 'heat' ? '<span class="muted">Brighter areas produced more xG. Goals are marked; tap one for details.</span>' : '<span class="muted">Tap a shot for details. Bigger circles are better chances.</span>';
  return `${modeSeg(mode)}<div class="smhead"><span class="op">← ${esc(names[1 - u])} · ${tot(1 - u).length} shots</span><span class="me">${esc(names[u])} · ${tot(u).length} shots →</span></div>
    ${shotMapSvg(events, u, sel, mode)}<div class="smdetail sm">${detail}</div>
    ${mode === 'heat' ? '<div class="smleg sm muted"><span><i class="k heat"></i>xG density (blurred)</span><span><i class="k goal"></i>Goal</span></div>' : '<div class="smleg sm muted"><span><i class="k goal"></i>Goal</span><span><i class="k save"></i>Saved</span><span><i class="k miss"></i>Off target</span><span><i class="k block"></i>Blocked</span></div>'}`;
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
  return `<div class="list wrap">${imp.map(i => `<div class="li"><span class="m num">${i.at}'</span><div class="grow"><div class="t">${esc(i.changes.map(changeWords).join(' · '))}</div><div class="s">Their xG per 90 ${fx(i.xfB)} → ${fx(i.xfA)}, yours ${fx(i.xaB)} → ${fx(i.xaA)}</div></div></div>`).join('')}</div>`;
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

/** Chance-creation network: lines from the player who made the key pass to the shooter. Attacking upwards. */
export function networkSvg(net, mine, sel) {
  const W = 300, H = 400, P = 14, fw = W - P * 2, fh = H - P * 2, X = x => P + x * fw, Y = y => P + (1 - (0.04 + y * 0.9)) * fh;
  const byId = new Map(net.nodes.map(n => [n.id, n])), rad = n => (n.shots || n.created ? 7 + Math.sqrt(n.xg + n.xgc) * 9 : 5);
  const pitch = `<rect x="${P}" y="${P}" width="${fw}" height="${fh}" rx="3" class="pl fill"/><line x1="${P}" x2="${P + fw}" y1="${P + fh / 2}" y2="${P + fh / 2}" class="pl"/><circle cx="${P + fw / 2}" cy="${P + fh / 2}" r="${fw * 0.15}" class="pl"/>
    <rect x="${P + fw * 0.2}" y="${P}" width="${fw * 0.6}" height="${fh * 0.15}" class="pl"/><rect x="${P + fw * 0.2}" y="${P + fh * 0.85}" width="${fw * 0.6}" height="${fh * 0.15}" class="pl"/>`;
  const edges = net.edges.map(e => {
    const a = byId.get(e.from), b = byId.get(e.to); if (!a || !b) return '';
    const x1 = X(a.x), y1 = Y(a.y), x2 = X(b.x), y2 = Y(b.y), d = Math.hypot(x2 - x1, y2 - y1) || 1, ra = rad(a) + 2, rb = rad(b) + 5;
    if (d < ra + rb) return '';
    const on = sel && (sel === e.from || sel === e.to);
    return `<line x1="${(x1 + (x2 - x1) * ra / d).toFixed(1)}" y1="${(y1 + (y2 - y1) * ra / d).toFixed(1)}" x2="${(x2 - (x2 - x1) * rb / d).toFixed(1)}" y2="${(y2 - (y2 - y1) * rb / d).toFixed(1)}" stroke-width="${(1.2 + Math.sqrt(e.xg) * 6).toFixed(1)}" class="edge ${e.goals ? 'g' : ''}${sel && !on ? ' dim' : ''}" marker-end="url(#ah-${mine ? 'm' : 'o'})"/>`;
  }).join('');
  const nodes = net.nodes.map(n => `<g class="node${n.shots || n.created ? '' : ' idle'}${sel === n.id ? ' sel' : ''}" data-act="netSel" data-id="${n.id}"><circle cx="${X(n.x).toFixed(1)}" cy="${Y(n.y).toFixed(1)}" r="${rad(n).toFixed(1)}"/><text x="${X(n.x).toFixed(1)}" y="${(Y(n.y) + rad(n) + 11).toFixed(1)}" text-anchor="middle">${esc(n.name.split(' ').slice(-1)[0])}</text></g>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="cnet ${mine ? 'me' : 'op'}" role="img" aria-label="Chance-creation network"><defs><marker id="ah-${mine ? 'm' : 'o'}" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" class="ahead"/></marker></defs>${pitch}${edges}${nodes}</svg>`;
}
export function networkBlock(events, players, side, formation, names, u, sel, sideAct) {
  const net = chanceNetwork(events, players, side, formation), n = sel && net.nodes.find(x => x.id === sel);
  const nm = id => net.nodes.find(x => x.id === id)?.name.split(' ').slice(-1)[0] || '?';
  const detail = n ? `<b>${esc(n.name)}</b> · ${n.shots} shot${n.shots === 1 ? '' : 's'} (${fx(n.xg)} xG${n.goals ? `, ${n.goals} goal${n.goals > 1 ? 's' : ''}` : ''}) · created ${n.created} (${fx(n.xgc)} xG${n.assists ? `, ${n.assists} assist${n.assists > 1 ? 's' : ''}` : ''})${net.edges.filter(e => e.from === n.id).length ? ` for ${net.edges.filter(e => e.from === n.id).map(e => esc(nm(e.to))).join(', ')}` : ''}`
    : '<span class="muted">Tap a player to see the chances they made and took.</span>';
  const top = [...net.edges].sort((a, b) => b.xg - a.xg).slice(0, 3);
  return `${sideAct ? `<div class="seg mini">${[u, 1 - u].map(sd => `<button class="${side === sd ? 'on' : ''}" data-act="${sideAct}" data-v="${sd}">${esc(names[sd])}</button>`).join('')}</div>` : ''}
    <div class="cnetwrap">${networkSvg(net, side === u, sel)}</div><div class="smdetail sm">${detail}</div>
    ${top.length ? `<div class="sm" style="margin:6px 0">Top links: ${top.map(e => `${esc(nm(e.from))} → ${esc(nm(e.to))} <span class="muted">${e.n} · ${fx(e.xg)} xG</span>`).join(' · ')}</div>` : '<p class="sm muted">No assisted chances yet.</p>'}
    <p class="note">Lines run from the player who made the key pass to the shooter; thicker means more xG, solid means a goal came from it. Players are drawn where they lined up in the formation so the pattern is easy to read; the live pitch shows where they actually were.</p>`;
}

/** Season shot book for your club (Tactics tab). */
export function seasonBlock(c, mode, sel, nameOf) {
  const book = seasonBook(c);
  if (!book) return '<div class="card"><p class="sm muted" style="margin:0">Your season shot book starts with your next match: every shot for and against, and who set up whose chances.</p></div>';
  const shots = bookShots(book).map(s => ({ ...s, side: s.mine ? 0 : 1, min: null }));
  const sum = m => { const x = shots.filter(s => s.mine === m); return { n: x.length, xg: x.reduce((t, s) => t + s.xg, 0), g: x.filter(s => s.type === 'goal').length }; };
  const f = sum(true), a = sum(false), pm = v => (v / book.matches).toFixed(2), pm1 = v => (v / book.matches).toFixed(1);
  const e = sel != null && shots.find(s => s.id === sel);
  const pairs = partnerships(book, nameOf).filter(p => p.kp).slice(0, 5), solo = partnerships(book, nameOf).filter(p => !p.kp).reduce((t, p) => t + p.n, 0);
  const sur = n => esc(String(n).split(' ').slice(-1)[0]);
  return `<div class="card">
    <div class="sm muted" style="margin-bottom:8px">Season ${book.season} · ${book.matches} match${book.matches === 1 ? '' : 'es'}${book.season !== c.season ? ' (last season)' : ''}</div>
    <div class="sbstats"><div><span class="sm muted">For, per match</span><b class="num">${pm(f.xg)} xG</b><span class="sm">${pm1(f.n)} shots · ${f.g} goals · ${(f.xg / Math.max(1, f.n)).toFixed(2)} xG a shot</span></div><div><span class="sm muted">Against, per match</span><b class="num">${pm(a.xg)} xG</b><span class="sm">${pm1(a.n)} shots · ${a.g} goals · ${(a.xg / Math.max(1, a.n)).toFixed(2)} xG a shot</span></div></div>
    ${modeSeg(mode)}<div class="smhead"><span class="op">← Against</span><span class="me">For →</span></div>${shotMapSvg(shots, 0, sel, mode)}
    <div class="smdetail sm">${e ? `${fx(e.xg)} xG · ${OUTCOME[e.type]}` : mode === 'heat' ? '<span class="muted">Brighter areas produced more xG across the season. Goals are marked.</span>' : '<span class="muted">Every shot this season, sized by xG.</span>'}</div>
    <div class="h3">Where your chances come from</div>${zonesHtml(shots, null, 0, ['Your attack', 'Opponents'])}
    <div class="h3">Top partnerships</div>${pairs.length ? `<div class="list">${pairs.map(p => `<div class="li"><div class="grow"><div class="t">${sur(p.from)} → ${sur(p.to)}</div><div class="s">${p.n} chance${p.n === 1 ? '' : 's'} · ${fx(p.xg)} xG${p.goals ? ` · ${p.goals} goal${p.goals > 1 ? 's' : ''}` : ''}</div></div></div>`).join('')}</div>` : '<p class="sm muted">No assisted chances yet.</p>'}
    ${solo ? `<p class="sm muted">${solo} of your ${f.n} shots came without a key pass (individual efforts, rebounds and penalties).</p>` : ''}
  </div>`;
}
