// Post-match analysis screen.
import * as C from '../core/career.js';
import { icon } from './icons.js';
import { absence } from './app.js';
import { badge } from './badge.js';
import { esc, ratingCls } from './util.js';
import { momentumSvg, xgTimelineSvg, xgLegend } from './match.js';
import { markers } from '../core/momentum.js';
import { decisions, whatIfText } from '../core/whatif.js';
import { shotMapBlock, zonesHtml, phasesHtml, oppChangesHtml, keyMomentsHtml, spellsHtml, halvesHtml, networkBlock } from './analysis.js';

export function renderPost(S) {
  const p = S.post, r = p.result, u = p.u, c = S.career;
  const [h, a] = [p.cfg.home.club, p.cfg.away.club];
  const goals = side => r.events.filter(e => e.type === 'goal' && e.side === side).map(e => `${esc(e.name.split(' ').slice(-1)[0])} ${e.min}'${e.pen ? ' (p)' : ''}`).join(', ');
  const tab = p.tab;
  const s = r.stats;
  const sl = (l, x, y, fmt = v => v) => { const t = x + y || 1; return `<div class="statline"><div class="row"><b class="num">${fmt(x)}</b><span>${l}</span><b class="num" style="text-align:right">${fmt(y)}</b></div><div class="dual"><i style="flex:${x / t + 0.0001}"></i><i style="flex:${y / t + 0.0001}"></i></div></div>`; };
  let body = '';
  if (tab === 'summary') {
    const mine = r.players.filter(x => x.side === u);
    const fitRows = mine.filter(x => x.mins > 0).map(x => { const pl = c.world.players[x.id], b = p.before.snap[x.id]; return pl && b ? { x, pl, b } : null; }).filter(Boolean);
    const newSusp = C.squad(c).filter(pl => pl.suspended && !(p.before.snap[pl.id]?.suspended));
    const injuries = r.injuries.filter(i => i.side === u);
    const motm = r.motm;
    const posDelta = p.before.pos == null ? 0 : p.before.pos - p.posAfter;
    const mom = r.momentum ? `<div class="h2">Match momentum</div><div class="mmom">${momentumSvg({ u, markSel: null }, r.momentum.map((v, i) => ({ from: i * 2 + 1, to: i * 2 + 2, v: u === 0 ? v : -v })), markers(r.events, 90), 90)}</div>` : '';
    body = `${mom}<div class="h2">Manager Review</div>
    ${p.review.length ? p.review.map(v => `<div class="rv ${v.tone}"><div class="t"><span class="dot"></span>${esc(v.title)}</div><p>${esc(v.text)}</p></div>`).join('') : '<div class="rv"><p>A routine match: nothing in the data stood out for better or worse.</p></div>'}
    ${whatIfBlock(p)}
    ${motm ? `<div class="h2">Player of the match</div><div class="card motm">${badge(motm.side === 0 ? h : a, 36, { user: motm.side === u })}<div class="grow" style="flex:1"><div style="font-weight:700;font-size:18px">${esc(motm.name)}</div><div class="sm muted">${esc(motm.side === 0 ? h.name : a.name)}</div></div><span class="ratingchip hi" style="font-size:20px">${motm.rating.toFixed(1)}</span></div>` : ''}
    ${p.summary?.cupResult ? `<div class="h2">${C.CUP_NAME}</div><div class="card"><div style="font-size:22px;font-weight:800" class="${p.summary.cupResult.won ? '' : 'red'}">${p.summary.cupResult.trophy ? 'Cup winners!' : p.summary.cupResult.won ? `Through to the ${esc(p.summary.cupResult.next.toLowerCase())}` : 'Knocked out'}</div><div class="sm muted">${p.summary.cupResult.won && !p.summary.cupResult.trophy ? 'The draw is on the League › Cup tab.' : ''}</div></div>` : `<div class="h2">League</div><div class="card row between"><div><div class="sm muted">${p.kind === 'league' ? 'Position' : esc(p.kind)}</div><div style="font-size:28px;font-weight:800">${C.ordinal(p.posAfter)}</div></div><div class="sm ${posDelta > 0 ? '' : posDelta < 0 ? 'red' : 'muted'}" style="font-weight:600;display:flex;align-items:center;gap:4px">${posDelta ? icon(posDelta > 0 ? 'arrowUp' : 'arrowDown') : ''}${posDelta ? `${Math.abs(posDelta)} place${Math.abs(posDelta) > 1 ? 's' : ''}` : p.before.pos == null ? 'First table of the season' : 'No change'}</div></div>`}
    ${boardCard(p.summary?.board)}
    ${injuries.length || newSusp.length ? `<div class="h2">Injuries and suspensions</div><div class="list">${injuries.map(i => { const pl = c.world.players[i.id], ab = pl && absence(c, pl); return `<div class="li"><span class="tag out">INJ</span><div class="grow"><div class="t">${esc(i.name)}</div><div class="s">${esc(ab ? `${ab.miss[0].toUpperCase()}${ab.miss.slice(1)}. ${ab.backText}.` : `${i.matches} match${i.matches > 1 ? 'es' : ''}`)}</div></div></div>`; }).join('')}${newSusp.map(pl => { const ab = absence(c, pl); return `<div class="li"><span class="tag out sus">${pl.susWhy === 'red' ? '<i class="rc"></i>' : 'BAN'}</span><div class="grow"><div class="t">${esc(pl.name)}</div><div class="s">${esc(ab ? `${ab.why}: ${ab.miss}. ${ab.backText}.` : '')}</div></div></div>`; }).join('')}</div>` : ''}
    <div class="h2">Fitness and morale <small>after recovery</small></div><div class="list">${fitRows.sort((x, y) => (x.pl.fitness - x.b.fitness) - (y.pl.fitness - y.b.fitness)).map(({ x, pl, b }) => {
      const df = pl.fitness - b.fitness, dm = Math.round(pl.morale - b.morale);
      return `<div class="li"><span class="pos">${x.role}</span><div class="grow"><div class="t">${esc(pl.name)}</div><div class="s">Played ${x.mins}' · ended the match at ${Math.round(x.endFit)} fitness</div></div><div style="text-align:right;flex:none" class="sm num"><div>Fit <b>${pl.fitness}</b> <span class="${df < -5 ? 'red' : 'muted'}">${df >= 0 ? '+' : ''}${df}</span></div><div>Mor <b>${Math.round(pl.morale)}</b> <span class="${dm < 0 ? 'red' : 'muted'}">${dm >= 0 ? '+' : ''}${dm}</span></div></div></div>`;
    }).join('')}</div>`;
  } else if (tab === 'ratings') {
    const list = side => r.players.filter(x => x.side === side && x.rating != null).sort((x, y) => (x.in - y.in) || (y.rating - x.rating)).map(x => `<div class="li"><span class="pos">${x.role}</span><div class="grow"><div class="t">${esc(x.name)}${x.goals ? ` <span class="sm red">${'●'.repeat(x.goals)}</span>` : ''}</div><div class="s">${x.mins}'${x.goals ? ` · ${x.goals} goal${x.goals > 1 ? 's' : ''}` : ''}${x.assists ? ` · ${x.assists} assist${x.assists > 1 ? 's' : ''}` : ''}${x.saves ? ` · ${x.saves} saves` : ''}${x.yellow ? ' · booked' : ''}${x.red ? ' · sent off' : ''}${x.in > 0 ? ` · on ${x.in}'` : ''}</div></div><span class="ratingchip ${ratingCls(x.rating)}">${x.rating.toFixed(1)}</span></div>`).join('');
    body = `<div class="h2">${esc(h.name)}</div><div class="list">${list(0)}</div><div class="h2">${esc(a.name)}</div><div class="list">${list(1)}</div>`;
  } else if (tab === 'analysis') {
    const start = r.startTactics || [p.cfg.home.tactics, p.cfg.away.tactics];
    body = `<div class="h2">Your tactical phases</div><div class="card">${phasesHtml(r.events, r.log, u, start[u], 90, p.names)}</div>
    <div class="h2">${esc(p.names[1 - u])}'s changes</div>${oppChangesHtml(r.events, r.log, u, start[1 - u], p.names)}
    <div class="h2">Chance creation</div><div class="card">${networkBlock(r.events, r.players.filter(x => x.side === (p.netSide ?? u)), p.netSide ?? u, (r.endTactics || [p.cfg.home.tactics, p.cfg.away.tactics])[p.netSide ?? u].formation, p.names, u, p.netSel, 'postNet')}</div>
    <div class="h2">Key moments</div>${keyMomentsHtml(r.events, u, p.names)}
    <div class="h2">Spells on top <small>by momentum</small></div>${spellsHtml(r.events, r.log, u, p.names)}
    <div class="h2">Half by half</div>${halvesHtml(r.events, r.log, u, p.names)}`;
  } else {
    body = `<div class="h2">Expected goals <small>cumulative</small></div><div class="mxgt">${xgLegend(r.events, u, p.names)}${xgTimelineSvg(r.events, u, 90)}</div><div style="margin-top:8px">${sl('Possession', s[0].poss, s[1].poss, v => v + '%')}${sl('Shots', s[0].shots, s[1].shots)}${sl('On target', s[0].onTarget, s[1].onTarget)}${sl('Expected goals', s[0].xg, s[1].xg, v => v.toFixed(2))}${sl('Saves', s[0].saves, s[1].saves)}${sl('Corners', s[0].corners, s[1].corners)}${sl('Fouls', s[0].fouls, s[1].fouls)}${sl('Yellow cards', s[0].yellows, s[1].yellows)}${sl('Red cards', s[0].reds, s[1].reds)}</div>${r.referee ? `<p class="note">Referee: ${r.referee >= 1.12 ? 'strict, quick to book' : r.referee <= 0.9 ? 'lenient, lets the game flow' : 'average'}${r.crowd >= 1.12 ? ' · a big, loud crowd' : r.crowd && r.crowd <= 0.85 ? ' · a small crowd' : ''}.</p>` : ''}
    <div class="h2">Shot map <small>sized by xG</small></div><div class="card">${shotMapBlock(r.events, u, p.names, p.shotSel, p.shotMode || 'dots')}</div>
    <div class="h2">Attacking zones</div>${zonesHtml(r.events, r.lanes, u, p.names)}
    <div class="h2">Chances by type</div><div class="list">${['buildup', 'counter', 'press', 'direct', 'setpiece'].map(k => `<div class="li"><div class="grow t">${{ buildup: 'Build-up play', counter: 'Counter-attacks', press: 'High turnovers', direct: 'Long balls', setpiece: 'Set pieces' }[k]}</div><span class="num sm">${s[0].byType[k].shots} · ${s[0].byType[k].xg.toFixed(2)}</span><span class="muted">|</span><span class="num sm">${s[1].byType[k].shots} · ${s[1].byType[k].xg.toFixed(2)}</span></div>`).join('')}</div><p class="note">Shots · xG for each side.</p>`;
  }
  const sh = r.shootout ? `<div class="sm muted" style="margin-top:4px">Penalties ${r.shootout[0]}–${r.shootout[1]}</div>` : '';
  return `<header class="top"><span></span><h1>Full time</h1><div class="topr"><button class="iconbtn" data-act="help" data-t="post" aria-label="Help">${icon('help')}</button></div></header><main>
  <div class="mhead"><div class="team">${badge(h, 52, { user: u === 0 })}<span>${esc(h.name)}</span><span class="sm muted" style="font-weight:500">${goals(0)}</span></div>
  <div><span class="live ft">FT</span><div class="score">${r.score[0]} – ${r.score[1]}</div>${sh}</div>
  <div class="team">${badge(a, 52, { user: u === 1 })}<span>${esc(a.name)}</span><span class="sm muted" style="font-weight:500">${goals(1)}</span></div></div>
  <div class="seg" style="margin-top:18px">${[['summary', 'Summary'], ['ratings', 'Ratings'], ['stats', 'Stats'], ['analysis', 'Analysis']].map(([k, l]) => `<button class="${tab === k ? 'on' : ''}" data-act="postTab" data-k="${k}">${l}</button>`).join('')}</div>
  ${body}
  <div style="position:sticky;bottom:calc(16px + var(--safe-b));margin-top:22px"><button class="btn" data-act="postDone">Continue</button></div></main>`;
}

function boardCard(b) {
  if (!b) return '';
  if (b.sacked) return `<div class="h2">The board</div><div class="card"><div style="font-size:20px;font-weight:800" class="red">Sacked</div><p class="sm" style="margin:6px 0 0">${esc(b.sacked)} Job offers are waiting on Home.</p></div>`;
  const u = b.ultimatum, r = b.review;
  const ult = u ? (u.issued ? `<b class="red">Ultimatum:</b> ${u.need} points from the next ${u.matches} league matches, or you are sacked.` : u.passed ? `<b>Ultimatum met</b> with ${u.pts} points. The board backs you for now.` : `Ultimatum: ${u.pts} of ${u.need} points, ${u.matches - u.played} match${u.matches - u.played === 1 ? '' : 'es'} left.`) : '';
  if (!r && !ult) return '';
  return `<div class="h2">The board</div><div class="card">${r ? `<div style="font-weight:800;font-size:18px">Board review: ${esc(r.status)}</div><ul class="rv-lines">${r.lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}${ult ? `<p class="sm" style="margin:${r ? '10px' : '0'} 0 0">${ult}</p>` : ''}</div>`;
}

/** Your decisions, replayed: what the rest of the match looked like with and without each one. */
function whatIfBlock(p) {
  const D = p.cfgJson ? decisions(p.result.userActions || []).slice(0, 3) : [];
  if (!D.length) return '';
  const label = d => d.acts.map(a => a.type === 'sub' ? `${a.name} on for ${a.name2}` : a.plan ? 'the change to player roles' : `the switch to ${Object.keys(a.to).filter(k => a.to[k] !== a.from[k]).map(k => String(a.to[k]).toLowerCase()).join(', ') || 'new tactics'}`).join(' and ');
  if (!p.whatif) return `<div class="h2">What if?</div><div class="card"><p class="sm" style="margin:0 0 10px">One match is mostly chance. Replay the rest of it ten times from each of your decisions, with and without it, to see what it really did.</p><button class="btn ghost" data-act="whatIf" ${p.wiBusy ? 'disabled' : ''}>${p.wiBusy ? `Replaying… ${p.wiDone || 0}/${D.length}` : `Replay my ${D.length === 1 ? 'decision' : `${D.length} decisions`}`}</button></div>`;
  return `<div class="h2">What if? <small>10 replays each</small></div>${p.whatif.map((w, i) => { const tone = Math.abs(w.dPts) > 2 * w.se && Math.abs(w.dPts) >= 0.1 ? (w.dPts > 0 ? 'good' : 'bad') : 'neutral'; return `<div class="rv ${tone}"><div class="t"><span class="dot"></span>${w.min}': ${esc(label(D[i]))}</div><p>${esc(whatIfText(w, 'It'))}</p></div>`; }).join('')}`;
}
