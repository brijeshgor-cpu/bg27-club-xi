// Recruitment by suitability: where a player would fit in your side and whether he suits how you play.
// Pure logic. Judged on ability alone (fitness, form and injuries ignored), like the squad-role report.
import { FORMATIONS, roleRating, familiarity, exAttr, traitsOf, TRAITS } from './player.js';
import { bestXI } from './ai.js';

const fresh = p => ({ ...p, fitness: 100, morale: 60, form: 6.6, injury: 0, suspended: 0 });
const ATT = new Set(['ST', 'WG', 'AM']), WIDE = new Set(['WG', 'FB', 'WB', 'WM']), BACK = new Set(['CB', 'DM']);

/** What the style asks of a player in this role: [attribute label, value, good threshold, poor threshold] or null. */
function styleNeed(p, role, style) {
  const a = p.attr, x = exAttr(p);
  switch (style) {
    case 'Possession': case 'Tiki-taka': return role === 'GK' ? null : ['passing', a.pas, style === 'Tiki-taka' ? 70 : 67, 55];
    case 'Counter-attacking': return ATT.has(role) ? ['pace', a.pac, 72, 60] : null;
    case 'Gegenpressing': return role === 'GK' ? null : ['work rate', x.wor, 70, 56];
    case 'Wing play': return WIDE.has(role) ? ['pace', a.pac, 70, 58] : role === 'ST' ? ['heading', x.hea, 68, 52] : null;
    case 'Direct': return role === 'ST' ? ['heading', x.hea, 68, 52] : BACK.has(role) ? ['strength', x.str, 68, 52] : null;
    case 'Low block': return BACK.has(role) || role === 'FB' ? ['defending', a.def, 68, 55] : null;
    default: return null;
  }
}

/**
 * How a player would fit: his best slot in your formation against the man first choice there now, and what your
 * style needs from that role. players: your squad; tactics: your current tactics.
 */
export function fitFor(players, tactics, p) {
  const f = FORMATIONS[tactics.formation] || FORMATIONS['4-3-3'];
  const others = players.filter(q => q.id !== p.id).map(fresh), sel = bestXI(others, tactics.formation, { rest: false });
  const byId = new Map(others.map(q => [q.id, q]));
  let best = null;
  f.forEach(([role], k) => {
    if ((role === 'GK') !== (p.pos === 'GK')) return;
    const inc = byId.get(sel.xi[k]), v = roleRating(p, role) * familiarity(p.pos, role), vi = inc ? roleRating(inc, role) * familiarity(inc.pos, role) : 0;
    if (!best || v - vi > best.d) best = { role, d: v - vi, inc };
  });
  if (!best) return null;
  const status = best.d >= 2 ? 'Would start' : best.d >= -3 ? 'Rotation' : 'Squad depth';
  const need = styleNeed(p, best.role, tactics.style);
  const style = !need ? null : need[1] >= need[2] ? { tone: 'good', text: `Suits ${tactics.style.toLowerCase()}: ${need[0]} ${Math.round(need[1])}` }
    : need[1] < need[3] ? { tone: 'bad', text: `Short of ${need[0]} for ${tactics.style.toLowerCase()} (${Math.round(need[1])})` } : null;
  return {
    role: best.role, status, vs: best.inc?.name || null, d: best.d, style,
    traits: traitsOf(p).map(k => TRAITS[k].label),
    text: `${status} as ${best.role}${best.inc && status !== 'Squad depth' ? `${status === 'Would start' ? ', ahead of ' : ', alongside '}${best.inc.name}` : ''}`,
  };
}
