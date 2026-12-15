// Home Screen icon. Run from tools/icon: node gen.cjs && node png.cjs (writes ../../icons/*.png; needs Playwright and the Inter font).
const fs = require('fs');
const RED = '#E60023', INK = '#1C1C1E';
function ball(cx, cy, r, ink = '#111') {
  const pent = (x, y, rad, rot) => Array.from({ length: 5 }, (_, i) => { const a = rot + i * 2 * Math.PI / 5; return `${(x + rad * Math.cos(a)).toFixed(1)},${(y + rad * Math.sin(a)).toFixed(1)}`; }).join(' ');
  const up = -Math.PI / 2, pr = r * 0.34; let outer = '', seams = '';
  for (let i = 0; i < 5; i++) { const a = up + i * 2 * Math.PI / 5; const vx = cx + pr * Math.cos(a), vy = cy + pr * Math.sin(a);
    outer += `<polygon points="${pent(cx + r * 1.02 * Math.cos(a), cy + r * 1.02 * Math.sin(a), r * 0.3, a + Math.PI)}"/>`;
    seams += `<line x1="${vx.toFixed(1)}" y1="${vy.toFixed(1)}" x2="${(cx + r * 0.72 * Math.cos(a)).toFixed(1)}" y2="${(cy + r * 0.72 * Math.sin(a)).toFixed(1)}"/>`; }
  const sw = r * 0.07;
  return `<clipPath id="b${cx}${cy}"><circle cx="${cx}" cy="${cy}" r="${r}"/></clipPath><circle cx="${cx}" cy="${cy}" r="${r}" fill="#fff"/>
  <g clip-path="url(#b${cx}${cy})" fill="${ink}" stroke="${ink}" stroke-width="${sw}" stroke-linejoin="round">${outer}<polygon points="${pent(cx, cy, pr, up)}"/>${seams}</g>
  <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${ink}" stroke-width="${sw * 1.5}"/>`;
}
const F = `font-family="Inter" font-weight="900" font-style="italic"`;
const V = {
  // A: red field, big white XI, BG27 above, ball as a badge
  A: `<rect width="1024" height="1024" fill="${RED}"/>
    <text x="512" y="300" text-anchor="middle" fill="#fff" font-family="Inter" font-weight="800" font-size="150" letter-spacing="-4" opacity=".92">BG27</text>
    <text x="468" y="760" text-anchor="middle" fill="#fff" ${F} font-size="520" letter-spacing="-30">XI</text>
    <circle cx="800" cy="770" r="132" fill="${RED}"/>${ball(800, 770, 112, INK)}`,
  // B: charcoal field, red shield with white stripes, ball on top, XI
  B: `<rect width="1024" height="1024" fill="${INK}"/>
    <path d="M392 470h240v250l-120 120-120-120Z" fill="${RED}"/>
    <path d="M456 500v300M568 500v300" stroke="${INK}" stroke-width="30"/>
    ${ball(512, 410, 170, INK)}
    <text x="512" y="232" text-anchor="middle" fill="#fff" ${F} font-size="150" letter-spacing="-4">CLUB <tspan fill="${RED}">XI</tspan></text>`,
  // C: white field, crest-like: XI red italic, ball, BG27 ink
  C: `<rect width="1024" height="1024" fill="#fff"/>
    <text x="512" y="270" text-anchor="middle" fill="${INK}" font-family="Inter" font-weight="800" font-size="160" letter-spacing="-5">BG27</text>
    <text x="512" y="720" text-anchor="middle" fill="${RED}" ${F} font-size="440" letter-spacing="-20">XI</text>
    <path d="M200 820 H824" stroke="${INK}" stroke-width="36" stroke-linecap="round"/>
    ${ball(512, 820, 95, INK)}`,
};
for (const [k, v] of Object.entries(V)) fs.writeFileSync(`${k}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">${v}</svg>`);
