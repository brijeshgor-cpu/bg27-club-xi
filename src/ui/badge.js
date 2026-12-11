// Minimal club badges: shape + one pattern + one tone.
let n = 0;
const SHAPES = {
  shield: 'M20 3 5 8.5v12C5 30 11.5 37 20 40c8.5-3 15-10 15-19.5v-12L20 3Z',
  crest: 'M6 5h28v16c0 9-6.5 15.5-14 19-7.5-3.5-14-10-14-19V5Z',
  round: 'M20 3a18.5 18.5 0 1 1 0 37 18.5 18.5 0 0 1 0-37Z',
  diamond: 'M20 2 38 21.5 20 41 2 21.5 20 2Z',
  hex: 'M20 2.5 36 11.5v20L20 40.5 4 31.5v-20L20 2.5Z',
};
export function badge(club, size = 40, opts = {}) {
  const b = club.badge || { shape: 'shield', pattern: 'plain', tone: '#111111' };
  const tone = opts.user ? '#E60023' : b.tone === '#E60023' && !opts.allowRed ? '#111111' : b.tone;
  const id = `bg${++n}`, d = SHAPES[b.shape] || SHAPES.shield;
  const pat = {
    plain: '',
    stripe: '<path d="M14 0h4v44h-4zM22 0h4v44h-4z" fill="#fff" opacity=".9"/>',
    half: '<rect x="20" y="0" width="22" height="44" fill="#fff" opacity=".9"/>',
    band: '<rect x="0" y="17" width="40" height="7" fill="#fff" opacity=".9"/>',
    chevron: '<path d="M6 14 20 24l14-10v6L20 30 6 20z" fill="#fff" opacity=".9"/>',
  }[b.pattern] || '';
  return `<svg class="badge" width="${size}" height="${size * 1.08}" viewBox="0 0 40 43" aria-label="${club.name?.replace(/"/g, '') || ''} badge"><defs><clipPath id="${id}"><path d="${d}"/></clipPath></defs>
  <path d="${d}" fill="${tone}"/><g clip-path="url(#${id})">${pat}</g>
  <path d="${d}" fill="none" stroke="${tone}" stroke-width="2"/><path d="${d}" fill="none" stroke="#fff" stroke-width="1.4" transform="translate(20 21.5) scale(.8) translate(-20 -21.5)" opacity=".85"/></svg>`;
}
