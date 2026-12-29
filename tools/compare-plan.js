// 予定の画面を docs/images/plan-mockup.png と並べた画像を作る: npm run compare:plan
// 上が見本、下が src/screen.js。2行の字形はPCのフォントで変わるので、差はその部分を除いて測る。
import { join } from 'node:path';
import { ROOT, launch, serve } from './browser.js';

// 見本はWindowsで撮ってあり、文字の縁の濃さが少し違う。
const LIMIT = 0.02;
const server = await serve({ '/blank.html': '<!DOCTYPE html>' });
const browser = await launch();
try {
  const page = await browser.newPage({ viewport: { width: 1332, height: 1000 } });
  await page.goto(`${server.origin}/blank.html`);
  await page.setContent('<body style="margin:16px;background:#8b9097;font:13px sans-serif;display:grid;grid-template-columns:repeat(5,240px);gap:18px 20px;width:max-content"></body>');
  const results = await page.evaluate(async () => {
    const { WIDTH, HEIGHT, drawScreen, loadFonts } = await import('/src/screen.js');
    await loadFonts(document.fonts);
    const now = new Date(2026, 11, 29, 14, 18, 30).getTime();
    const MINUTE = 60_000;
    const running = (kind, minutes, left) => ({ status: 'running', kind, length: minutes * MINUTE, endsAt: now + left * MINUTE });
    const note = (name, time, active = true) => ({ name, time, active });
    const cases = [
      ['集中50分', running('focus', 50, 31.5), note('資料作成', '14:50まで')],
      ['休憩10分', running('break', 10, 6.5), note('休憩', '15:00まで')],
      ['集中90分', running('focus', 90, 62.5), note('設計レビュー', '15:21まで')],
      ['長い作業名', running('focus', 50, 8.5), note('四半期報告の資料作成', '14:27まで')],
      ['空き時間', { status: 'idle' }, note('会議', '14:30から', false)],
    ];
    const image = new Image();
    image.src = '/docs/images/plan-mockup.png';
    await image.decode();
    const canvas = () => Object.assign(document.createElement('canvas'), { width: WIDTH, height: HEIGHT });
    const summary = [];
    ['light', 'dark'].forEach((themeMode, row) => cases.forEach(([label, pomodoro, lines], column) => {
      const expected = canvas().getContext('2d');
      expected.drawImage(image, -(20 + 260 * column), -(76 + 330 * row));
      const actual = canvas().getContext('2d', { alpha: false });
      drawScreen(actual, { now, pomodoro, note: lines, themeMode });
      const [a, b] = [expected, actual].map((ctx) => ctx.getImageData(0, 0, WIDTH, HEIGHT).data);
      let different = 0;
      for (let i = 0; i < a.length; i += 4) {
        const x = (i / 4) % WIDTH;
        const y = Math.floor(i / 4 / WIDTH);
        if (x >= 28 && x < 212 && y >= 190 && y < 250) continue;
        if ([0, 1, 2].some((c) => Math.abs(a[i + c] - b[i + c]) > 48)) different++;
      }
      const ratio = different / (WIDTH * HEIGHT);
      summary.push({ label: `${label} ${themeMode}`, ratio });
      const cell = document.createElement('div');
      const title = document.createElement('div');
      title.textContent = `${label}　差 ${(ratio * 100).toFixed(2)}%`;
      cell.append(title, expected.canvas, actual.canvas);
      document.body.append(cell);
    }));
    return summary;
  });
  const output = process.argv[2] ?? join(ROOT, 'docs/images/plan-compare.png');
  await page.screenshot({ path: output, fullPage: true });
  for (const { label, ratio } of results) console.log(`${(ratio * 100).toFixed(2)}%  ${label}`);
  console.log(`画像: ${output}`);
  if (results.some(({ ratio }) => ratio > LIMIT)) {
    console.error(`差が${LIMIT * 100}%を超えた画面がある`);
    process.exitCode = 1;
  }
} finally {
  await browser.close();
  server.close();
}
