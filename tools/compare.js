// 全部の状態を見本と並べた画像を作る: npm run compare
// 左が見本、右が src/screen.js。差は、色の差がRGBのどれかで48を超えた画素の割合。
import { join } from 'node:path';
import { ROOT, launch, serve } from './browser.js';

const PHASES = ['idle', 'focus', 'last5', 'break', 'paused', 'finished'];
const LABEL = {
  idle: '動かしていない', focus: '集中', last5: '残り5分', break: '休憩', paused: '一時停止', finished: '終了',
};
const HOUR = { light: '14:05', dark: '20:05' };
const LIMIT = 0.01;

const server = await serve({ '/blank.html': '<!DOCTYPE html>' });
const browser = await launch();
try {
  const cells = [];
  const mockup = await browser.newPage({ viewport: { width: 240, height: 296 } });
  for (const theme of ['light', 'dark']) {
    for (const link of ['on', 'cut']) {
      for (const phase of PHASES) {
        const time = `${HOUR[theme]}:${link === 'cut' ? '31' : '30'}`;
        await mockup.goto(`${server.origin}/docs/mockup-round5.html?view=a&t=${time}&phase=${phase}&theme=${theme}&link=${link}`);
        await mockup.waitForSelector('svg.scr');
        // 見本だけ角が丸く切り抜かれているので、四角に戻してから比べる。
        await mockup.addStyleTag({ content: '.scr{border-radius:0!important}' });
        const png = (await mockup.screenshot()).toString('base64');
        cells.push({ phase, link, time, png, label: `${LABEL[phase]}${link === 'cut' ? '・切断' : ''} ${time}` });
      }
    }
  }

  const page = await browser.newPage({ viewport: { width: 1700, height: 1000 } });
  await page.goto(`${server.origin}/blank.html`);
  await page.setContent('<body style="margin:16px;background:#8b9097;font:13px sans-serif;display:grid;grid-template-columns:repeat(3,500px);gap:18px 24px;width:max-content"></body>');
  const results = await page.evaluate(async (items) => {
    const { WIDTH, HEIGHT, drawScreen, loadFonts } = await import('/src/screen.js');
    await loadFonts(document.fonts);
    const pomodoroAt = {
      idle: () => ({ status: 'idle' }),
      focus: (now) => ({ status: 'running', kind: 'focus', endsAt: now + 1_044_000, length: 1_500_000 }),
      last5: (now) => ({ status: 'running', kind: 'focus', endsAt: now + 276_000, length: 1_500_000 }),
      break: (now) => ({ status: 'running', kind: 'break', endsAt: now + 204_000, length: 300_000 }),
      paused: () => ({ status: 'paused', kind: 'focus', remaining: 700_000, length: 1_500_000 }),
      finished: (now) => ({ status: 'finished', kind: 'focus', finishedAt: now }),
    };
    const canvas = () => Object.assign(document.createElement('canvas'), { width: WIDTH, height: HEIGHT });
    const pixels = (ctx) => ctx.getImageData(0, 0, WIDTH, HEIGHT).data;
    const summary = [];
    for (const { phase, link, time, png, label } of items) {
      const [h, m, s] = time.split(':').map(Number);
      const now = new Date(2026, 11, 28, h, m, s).getTime();
      const expected = canvas().getContext('2d');
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      expected.drawImage(image, 0, 0);
      const actual = canvas().getContext('2d', { alpha: false });
      drawScreen(actual, { now, pomodoro: pomodoroAt[phase](now), disconnected: link === 'cut' });
      const a = pixels(expected);
      const b = pixels(actual);
      let different = 0;
      for (let i = 0; i < a.length; i += 4) {
        if ([0, 1, 2].some((c) => Math.abs(a[i + c] - b[i + c]) > 48)) different++;
      }
      const ratio = different / (WIDTH * HEIGHT);
      summary.push({ label, ratio });
      const cell = document.createElement('div');
      const title = document.createElement('div');
      title.textContent = `${label}　見本 / 実装　差 ${(ratio * 100).toFixed(2)}%`;
      cell.append(title, expected.canvas, ' ', actual.canvas);
      document.body.append(cell);
    }
    return summary;
  }, cells);

  const output = process.argv[2] ?? join(ROOT, 'docs/images/compare.png');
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
