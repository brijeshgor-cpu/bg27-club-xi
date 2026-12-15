const { chromium } = require('playwright'); const fs = require('fs');
(async () => { const b = await chromium.launch(); const svg = fs.readFileSync('A.svg').toString('base64');
  for (const [n, s] of [['apple-touch-icon.png', 180], ['icon-192.png', 192], ['icon-512.png', 512], ['favicon-32.png', 32]]) {
    const p = await b.newPage({ viewport: { width: s, height: s } });
    await p.setContent(`<body style="margin:0"><img src="data:image/svg+xml;base64,${svg}" style="width:${s}px;height:${s}px;display:block">`); await p.waitForTimeout(200);
    await p.screenshot({ path: require('path').join(__dirname, '../../icons', n) }); await p.close(); }
  await b.close(); })();
