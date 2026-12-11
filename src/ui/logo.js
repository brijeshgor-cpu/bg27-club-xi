// BG27 Club XI crest as inline SVG. Ink parts use currentColor so the crest follows the theme;
// the ball and the stripe gaps stay white in both themes.
const RED = '#E60023';

function ball(cx, cy, r) {
  const pent = (x, y, rad, rot) => Array.from({ length: 5 }, (_, i) => {
    const a = rot + i * 2 * Math.PI / 5;
    return `${(x + rad * Math.cos(a)).toFixed(1)},${(y + rad * Math.sin(a)).toFixed(1)}`;
  }).join(' ');
  const up = -Math.PI / 2, pr = r * 0.34;
  let outer = '', seams = '';
  for (let i = 0; i < 5; i++) {
    const a = up + i * 2 * Math.PI / 5; // each seam runs from a centre vertex to an edge pentagon
    const vx = cx + pr * Math.cos(a), vy = cy + pr * Math.sin(a);
    outer += `<polygon points="${pent(cx + r * 1.02 * Math.cos(a), cy + r * 1.02 * Math.sin(a), r * 0.3, a + Math.PI)}"/>`;
    seams += `<line x1="${vx.toFixed(1)}" y1="${vy.toFixed(1)}" x2="${(cx + r * 0.72 * Math.cos(a)).toFixed(1)}" y2="${(cy + r * 0.72 * Math.sin(a)).toFixed(1)}"/>`;
  }
  return `<clipPath id="lgBall"><circle cx="${cx}" cy="${cy}" r="${r}"/></clipPath>
  <circle cx="${cx}" cy="${cy}" r="${r}" fill="#fff"/>
  <g clip-path="url(#lgBall)" fill="#111" stroke="#111" stroke-width="2" stroke-linejoin="round">${outer}<polygon points="${pent(cx, cy, pr, up)}"/>${seams}</g>
  <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#111" stroke-width="3.2"/>`;
}

export function crest(size = 190) {
  return `<svg class="crest" width="${size}" height="${Math.round(size * 270 / 260)}" viewBox="0 0 260 270" role="img" aria-label="BG27 Club XI">
  <g fill="none" stroke="currentColor" stroke-width="10" stroke-linejoin="round">
    <path d="M40 100V42L130 14l90 28v58"/>
    <path d="M44 156C50 188 70 212 100 230"/>
    <path d="M216 156C210 188 190 212 160 230"/>
  </g>
  <text x="130" y="82" text-anchor="middle" fill="currentColor" font-family="-apple-system, 'SF Pro Display', 'Helvetica Neue', Arial, sans-serif" font-weight="800" font-size="44" letter-spacing="-1">BG27</text>
  <g font-family="-apple-system, 'SF Pro Display', 'Helvetica Neue', 'Arial Black', Arial, sans-serif" font-weight="900" font-style="italic" font-size="74" letter-spacing="-4">
    <text x="12" y="150" fill="currentColor" textLength="160" lengthAdjust="spacingAndGlyphs">CLUB</text>
    <text x="178" y="150" fill="${RED}" textLength="72" lengthAdjust="spacingAndGlyphs">XI</text>
  </g>
  <path d="M106 196h48v42l-24 22-24-22Z" fill="${RED}"/>
  <path d="M119 204v44M141 204v44" stroke="#fff" stroke-width="6"/>
  ${ball(130, 186, 30)}
</svg>`;
}
