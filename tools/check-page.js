// ページをChromeで開き、ボタンを順に押して確かめる: npm run check:page
// 1回目はそのまま、2回目は時計とUSB機器だけを偽物にする。H.264の変換は、どちらも本物を使う。
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { ROOT, launch, serve } from './browser.js';

const browser = await launch();
console.log(`Chrome ${browser.version()}`);

async function open(server, setup) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(() => {
    window.notified = [];
    window.permissionRequests = 0;
    window.Notification = class {
      static permission = 'default';
      static async requestPermission() {
        window.permissionRequests++;
        this.permission = 'granted';
        return 'granted';
      }
      constructor(title) { window.notified.push(title); }
    };
  });
  if (setup) await page.addInitScript(setup);
  await page.goto(server.origin);
  const click = (id) => page.click(`#${id}`);
  const expectText = (id, text) => page.waitForFunction(
    ([i, t]) => document.getElementById(i).textContent.includes(t), [id, text], { timeout: 10_000 },
  ).catch(async () => assert.fail(`#${id} が「${text}」にならない: ${await page.textContent(`#${id}`)}`));
  return { page, errors, click, expectText, done: () => context.close() };
}
const ok = (text) => console.log(`ok  ${text}`);

async function checkPlainPage() {
  const server = await serve();
  const { page, errors, click, expectText, done } = await open(server);
  await expectText('monitor-status', '見つかりません');
  await expectText('toggle', '開始');
  assert.ok(await page.isDisabled('#stop'));
  for (const label of ['一時停止', '再開', '一時停止']) {
    await click('toggle');
    await expectText('toggle', label);
  }
  assert.equal(await page.evaluate(() => window.permissionRequests), 1);
  await click('stop');
  await expectText('toggle', '開始');
  assert.ok(await page.isDisabled('#stop'));
  assert.deepEqual(errors, []);
  ok('モニターなし: 開始、一時停止、再開、停止。通知の許可は1回だけ。コンソールのエラーなし');
  await done();
  server.close();
}

async function checkTheme() {
  const server = await serve();
  const { page, errors, expectText, done } = await open(server);
  const expectBackground = (red) => page.waitForFunction((expected) => {
    const ctx = new OffscreenCanvas(240, 296).getContext('2d');
    ctx.drawImage(document.getElementById('screen'), 0, 0);
    return ctx.getImageData(120, 260, 1, 1).data[0] === expected;
  }, red, { timeout: 10_000 }).catch(() => assert.fail(`背景の赤が ${red} にならない`));
  const selected = () => page.locator('#theme input:checked').inputValue();
  const LIGHT = 241;
  const DARK = 16;
  const hour = await page.evaluate(() => new Date().getHours());

  await expectText('toggle', '開始');
  assert.equal(await selected(), 'auto');
  await expectBackground(hour >= 7 && hour < 18 ? LIGHT : DARK);
  for (const [value, red] of [['light', LIGHT], ['dark', DARK], ['light', LIGHT], ['dark', DARK]]) {
    await page.check(`#theme [value=${value}]`);
    await expectBackground(red);
    if (value === 'light') await page.screenshot({ path: join(ROOT, 'test-results/theme-light.png') });
    await page.reload();
    await expectText('toggle', '開始');
    assert.equal(await selected(), value);
    await expectBackground(red);
  }
  await page.check('#theme [value=auto]');
  await expectBackground(hour >= 7 && hour < 18 ? LIGHT : DARK);
  assert.deepEqual(errors, []);
  ok('配色: 最初は自動。ライトとダークへの切り替え、開き直した後の引き継ぎ、自動に戻すこと');
  await done();
  server.close();
}

async function checkWithFakes() {
  const wrapper = "import '/testing/worker-fakes.js'; import '/src/worker.js?real';";
  const server = await serve({ '/src/worker.js': wrapper });
  const { page, errors, click, expectText, done } = await open(server, () => {
    window.fakes = new BroadcastChannel('fakes');
    window.requests = [];
    const usb = {
      getDevices: async () => [],
      requestDevice: async (options) => {
        window.requests.push(options);
        window.fakes.postMessage({ do: 'plug', inUse: true });
      },
    };
    Object.defineProperty(navigator, 'usb', { value: usb });
  });
  const fake = (message) => page.evaluate((m) => window.fakes.postMessage(m), message);
  const readDevice = () => page.evaluate(() => new Promise((resolve) => {
    window.fakes.addEventListener('message', ({ data }) => {
      const packets = data.packets.map(({ kind, bytes }) => ({ kind, bytes: Array.from(bytes) }));
      resolve({ log: data.log, packets });
    }, { once: true });
    window.fakes.postMessage({ do: 'read' });
  }));

  await expectText('monitor-status', '見つかりません');
  await click('monitor');
  await expectText('monitor-status', '使用中');
  assert.deepEqual(await page.evaluate(() => window.requests),
    [{ filters: [{ vendorId: 0x05ac, productId: 0x12ad }] }]);
  await fake({ do: 'release' });
  await expectText('monitor-status', '映しています');
  await expectText('monitor', '切断');
  ok('機器の選択、使用中の表示、空いた後の自動接続');

  await click('toggle');
  await expectText('toggle', '一時停止');
  await fake({ do: 'skip', ms: 25 * 60_000 });
  await expectText('toggle', '次を開始');
  await page.waitForFunction(() => window.notified.length === 1);
  await click('toggle');
  await expectText('toggle', '一時停止');
  await fake({ do: 'skip', ms: 3 * 3600_000 });
  await expectText('toggle', '次を開始');
  await page.waitForFunction(() => window.notified.length === 2);
  assert.deepEqual(await page.evaluate(() => window.notified), ['集中おわり', '休憩おわり']);
  await click('stop');
  await expectText('toggle', '開始');
  ok('集中と休憩の終わり、通知、自動で次を始めないこと');

  await fake({ do: 'unplug' });
  await expectText('monitor-status', 'つなぎ直しています');
  await fake({ do: 'plug', inUse: false });
  await expectText('monitor-status', '映しています');
  await click('toggle'); // 切断の画面を、進行中の外周にする
  await page.waitForFunction(() => parseInt(document.getElementById('sent').textContent, 10) >= 3);
  ok('抜き差しの後の自動接続');

  await click('monitor');
  await expectText('monitor-status', 'つながっていません');
  await expectText('monitor', 'モニターをつなぐ');
  const { log, packets } = await readDevice();
  assert.deepEqual(log.slice(-2), ['feed', 'close']);
  const picture = await decodeLast(page, packets);
  const output = join(ROOT, 'test-results/disconnected.png');
  await page.locator('#decoded').screenshot({ path: output });
  // 背景と、赤い「切断」のある行。ライトとダークのどちらの時刻に動かしても通る。
  const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 12);
  assert.ok(near(picture.background, [241, 242, 244]) || near(picture.background, [16, 18, 22]),
    `背景の色: ${picture.background}`);
  assert.ok(picture.red > 100, `「切断」の赤い画素: ${picture.red}`);
  assert.equal(picture.size, '240x296');
  assert.deepEqual(errors, []);
  ok(`切断: 最後に送ったH.264を復号すると、切断の画面になる（${output}）。コンソールのエラーなし`);
  await done();
  server.close();
}

/** 最後のfeedからsdatを、cvrpからavcCを取り出し、ブラウザの復号器で絵に戻す。 */
function decodeLast(page, packets) {
  const find = (packet, name) => {
    const bytes = Buffer.from(packet.bytes);
    const at = bytes.indexOf([...name].reverse().join(''));
    return [...bytes.subarray(at + 4, at - 4 + bytes.readUInt32LE(at - 4))];
  };
  const last = packets.filter((p) => p.kind === 'feed').at(-1);
  const input = {
    nalu: find(last, 'sdat'),
    avcC: find(packets.filter((p) => p.kind === 'cvrp').at(-1), 'datv'),
  };
  return page.evaluate(async ({ nalu, avcC }) => {
    const canvas = Object.assign(document.createElement('canvas'), { id: 'decoded', width: 240, height: 296 });
    document.body.append(canvas);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    let size;
    let failure;
    const decoder = new VideoDecoder({
      output(frame) {
        size = `${frame.displayWidth}x${frame.displayHeight}`;
        ctx.drawImage(frame, 0, 0);
        frame.close();
      },
      error(error) { failure = error; },
    });
    const codec = `avc1.${avcC.slice(1, 4).map((b) => b.toString(16).padStart(2, '0')).join('')}`;
    decoder.configure({ codec, description: Uint8Array.from(avcC) });
    decoder.decode(new EncodedVideoChunk({ type: 'key', timestamp: 0, data: Uint8Array.from(nalu) }));
    await decoder.flush();
    if (failure) throw failure;
    const { data } = ctx.getImageData(80, 195, 80, 32);
    let red = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] > 170 && data[i + 1] < 120 && data[i + 2] < 100) red++;
    return { size, red, background: [...ctx.getImageData(120, 260, 1, 1).data.slice(0, 3)] };
  }, input);
}

try {
  await checkPlainPage();
  await checkTheme();
  await checkWithFakes();
} finally {
  await browser.close();
}
