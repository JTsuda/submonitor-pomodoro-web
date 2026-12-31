// ページをChromeで開き、ボタンを順に押して確かめる: npm run check:page
// 一部だけなら、plain、broken、theme、monitor、plan、fileから選ぶ: npm run check:page -- plan
// monitor、plan、fileは、時計とUSB機器だけを偽物にする。fileは、ファイルの選択と許可も偽物で、中身はOPFSの本物。
// H.264の変換は、どれも本物を使う。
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
  const expectValue = (id, value) => page.waitForFunction(
    ([i, v]) => document.getElementById(i).value === v, [id, value], { timeout: 10_000 },
  ).catch(async () => assert.fail(`#${id} の値が「${value}」にならない: ${await page.inputValue(`#${id}`)}`));
  return { page, errors, click, expectText, expectValue, done: () => context.close() };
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

async function checkBrokenFiles() {
  // 古いファイルが混ざり、importする名前が見つからない状態。前者はページ、後者はWorkerが止まる。
  for (const [path, text] of [['/src/pomodoro.js', '読み込めませんでした'], ['/src/session.js', '動かせませんでした']]) {
    const server = await serve({ [path]: 'export {};' });
    const { expectText, done } = await open(server);
    await expectText('monitor-status', text);
    await expectText('monitor-status', 'Ctrl+Shift+R');
    await done();
    server.close();
  }
  ok('古いファイルが混ざって動かないときは、読み込み直すように案内する');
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

async function checkPlan() {
  const wrapper = "import '/testing/worker-fakes.js'; import '/src/worker.js?real';";
  const server = await serve({ '/src/worker.js': wrapper });
  const { page, errors, click, expectText, done } = await open(server, () => {
    // Workerと同じだけ、ページの時計も進める。
    const realNow = Date.now;
    let offset = 0;
    Date.now = () => realNow() + offset;
    new BroadcastChannel('fakes').onmessage = ({ data }) => { if (data.do === 'skip') offset += data.ms; };
    window.fakes = new BroadcastChannel('fakes');
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text) => { window.copied = text; } } });
  });
  const skipMinutes = (minutes) => page.evaluate((ms) => window.fakes.postMessage({ do: 'skip', ms }), minutes * 60_000);
  const expectNow = (text) => page.waitForFunction(
    (t) => document.querySelector('#running-entries [aria-current]')?.textContent.includes(t), text, { timeout: 10_000 },
  ).catch(() => assert.fail(`今の区間が「${text}」にならない`));
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('plan')));
  const notified = () => page.evaluate(() => window.notified);
  const LONG = '四半期報告の資料作成と見直し';

  await expectText('toggle', '開始');
  assert.deepEqual([await page.inputValue('#focus-minutes'), await page.inputValue('#break-minutes')], ['25', '5']);
  await page.fill('#focus-minutes', '181');
  await page.press('#focus-minutes', 'Tab');
  await expectText('minutes-status', '25分に戻しました');
  await page.fill('#focus-minutes', '50');
  await page.fill('#break-minutes', '10');
  await page.press('#break-minutes', 'Tab');
  await page.reload();
  await expectText('toggle', '開始');
  assert.deepEqual([await page.inputValue('#focus-minutes'), await page.inputValue('#break-minutes')], ['50', '10']);
  await click('toggle');
  await expectText('toggle', '一時停止');
  await skipMinutes(49);
  await page.waitForTimeout(1500); // 25分の設定が残っていれば、ここで終わってしまう
  await expectText('toggle', '一時停止');
  await skipMinutes(1);
  await expectText('toggle', '次を開始');
  assert.deepEqual(await notified(), ['集中おわり']);
  await click('toggle');
  await expectText('toggle', '一時停止');
  await page.reload(); // 進めた時計を戻す。後で開き直しても、予定の時刻とずれないようにする
  await expectText('toggle', '開始');
  await click('toggle');
  await expectText('toggle', '一時停止');
  ok('分数: 範囲外は戻す。開き直した後も残り、次の区間から使う');

  await page.fill('#plan-text', `50分 ${LONG}\n0分 休憩\n10:00 会議`);
  await expectText('plan-errors', '2行目: 長さが0です');
  await expectText('plan-errors', '3行目');
  assert.ok(await page.isDisabled('#confirm-plan'));
  await page.fill('#plan-text', `50分 ${LONG}\n10分 休憩\n30分 メール返信`);
  await expectText('draft-entries', LONG);
  assert.equal(await page.locator('#draft-entries li').count(), 3);
  assert.equal(await page.textContent('#plan-errors'), '');
  await page.screenshot({ path: join(ROOT, 'test-results/plan-draft.png'), fullPage: true });
  ok('予定: 読み取り結果と、間違いの行番号と理由。間違いがあれば確定できない');

  await click('confirm-plan'); // ポモドーロの途中から切り替える
  await expectNow(LONG);
  assert.deepEqual([await page.isVisible('#toggle'), await page.isVisible('#extend'), await page.isVisible('#skip')],
    [false, true, true]);
  const before = await saved();
  await click('extend');
  await page.waitForFunction((end) => JSON.parse(localStorage.getItem('plan'))[0].end === end, before[0].end + 300_000);
  const extended = await saved();
  assert.deepEqual(extended.map((e) => e.end - e.start), [55, 10, 30].map((m) => m * 60_000));
  await page.screenshot({ path: join(ROOT, 'test-results/plan-running.png'), fullPage: true });
  await page.reload();
  await expectNow(LONG);
  assert.deepEqual(await saved(), extended);
  await click('skip');
  await expectNow('休憩');
  assert.equal((await saved())[1].end, extended[1].end);
  assert.deepEqual(await notified(), []);
  ok('予定: ポモドーロからの切り替え、+5分、開き直した後の続き、次へ');

  await page.evaluate(() => Notification.requestPermission()); // 開き直すと、偽の通知の許可も戻る
  await skipMinutes((extended[1].end - await page.evaluate(() => Date.now())) / 60_000);
  await expectNow('メール返信');
  assert.deepEqual(await notified(), ['休憩おわり']);
  await click('stop');
  await page.waitForSelector('#toggle:visible');
  await expectText('toggle', '開始');
  assert.equal(await saved(), null);
  assert.match(await page.inputValue('#plan-text'), /メール返信/);
  assert.ok(await page.isEnabled('#confirm-plan'));
  ok('予定: 時刻が来たら次に進んで通知。停止で時計に戻り、入力欄の文は残る');

  const later = await page.evaluate(() => {
    const two = (n) => String(n).padStart(2, '0');
    return [30, 40].map((m) => new Date(Date.now() + m * 60_000)).map((d) => `${two(d.getHours())}:${two(d.getMinutes())}`);
  });
  await page.fill('#plan-text', `10分 作業\n${later.join('-')} 会議`);
  await click('confirm-plan');
  await expectNow('作業');
  await skipMinutes(12);
  await page.waitForFunction(() => document.getElementById('extend').disabled);
  assert.equal(await page.locator('#running-entries [aria-current]').count(), 0);
  await click('skip');
  await expectNow('会議');
  assert.ok(await page.isEnabled('#extend'));
  await click('skip');
  await page.waitForSelector('#toggle:visible');
  await expectText('toggle', '開始');
  ok('予定: 空き時間は+5分を押せず、次へは使える。最後の区間で次へを押すと時計に戻る');

  const around = await page.evaluate(() => {
    const two = (n) => String(n).padStart(2, '0');
    return [-1, 2].map((m) => new Date(Date.now() + m * 60_000)).map((d) => `${two(d.getHours())}:${two(d.getMinutes())}`);
  });
  await page.fill('#plan-text', `${around.join('-')} 延長`);
  await click('confirm-plan');
  await expectNow('延長');
  const [{ end }] = await saved();
  await click('extend');
  await page.waitForFunction((e) => JSON.parse(localStorage.getItem('plan'))[0].end > e, end);
  await skipMinutes(3);
  await page.waitForFunction(() => document.getElementById('confirm-plan').disabled); // 文の時刻が全部過ぎた
  await expectNow('延長');
  assert.equal(await page.textContent('#plan-errors'), '');
  await click('stop');
  await page.waitForSelector('#toggle:visible');
  ok('予定: +5分で元の終了時刻を過ぎても、進行中は間違いを出さない');

  await click('copy-prompt');
  await expectText('copy-status', 'コピーしました');
  assert.match(await page.evaluate(() => window.copied), /作業名は全角8文字以内/);
  assert.deepEqual(errors, []);
  ok('AIへの頼み方のコピー。コンソールのエラーなし');
  await done();
  server.close();
}

async function checkFile() {
  const files = {};
  const setWorker = (permission) => {
    files['/src/worker.js'] = `import '/testing/first-permission.js'; import '/testing/worker-fakes.js'; import '/src/worker.js?real';`;
    files['/testing/first-permission.js'] = `globalThis.firstFilePermission = '${permission}';`;
  };
  setWorker('granted');
  const server = await serve(files);
  const { page, errors, click, expectText, expectValue, done } = await open(server, () => {
    window.fakes = new BroadcastChannel('fakes');
    window.pickerOptions = [];
    window.showOpenFilePicker = async (options) => {
      window.pickerOptions.push(options);
      if (window.cancelPicker) throw new DOMException('', 'AbortError');
      return [await (await navigator.storage.getDirectory()).getFileHandle('plan.txt')];
    };
    FileSystemHandle.prototype.requestPermission = async ({ mode }) => {
      window.requestedMode = mode;
      const permission = window.nextPermission ?? 'granted';
      window.fakes.postMessage({ do: 'permit', permission });
      return permission;
    };
  });
  const write = (text) => page.evaluate(async (t) => {
    const root = await navigator.storage.getDirectory();
    const stream = await (await root.getFileHandle('plan.txt', { create: true })).createWritable();
    await stream.write(t);
    await stream.close();
  }, text);
  const running = () => page.textContent('#running-entries');
  const expectIdle = async () => {
    await page.waitForSelector('#toggle:visible');
    await expectText('toggle', '開始');
  };
  const waitForChecks = () => page.waitForTimeout(3500); // 確認は3秒ごと

  await expectIdle();
  await expectText('file-name', '選んでいません');
  assert.ok(await page.isHidden('#drop-file'));
  await write('50分 作業\n10分 休憩');
  await page.evaluate(() => { window.cancelPicker = true; });
  await click('choose-file');
  await expectText('file-name', '選んでいません');
  await page.evaluate(() => { window.cancelPicker = false; });
  assert.equal(await page.evaluate(() => window.permissionRequests), 0);
  await click('toggle'); // ポモドーロの途中から切り替える
  await expectText('toggle', '一時停止');
  await click('choose-file');
  await expectText('running-entries', '作業');
  await expectText('file-name', 'plan.txt');
  await expectText('file-applied', '月');
  await expectText('file-status', '自動で反映します');
  assert.equal(await page.inputValue('#plan-text'), '50分 作業\n10分 休憩');
  assert.equal(await page.evaluate(() => window.permissionRequests), 1);
  assert.deepEqual(await page.evaluate(() => window.pickerOptions.at(-1).types[0].accept), { 'text/plain': ['.txt'] });
  ok('ファイル: 選ぶとその場で反映し、入力欄も入れ替える。選ばずに閉じても何も変わらない');

  await click('extend');
  await page.waitForFunction(() => {
    const [{ start, end }] = JSON.parse(localStorage.getItem('plan'));
    return end - start === 55 * 60_000;
  });
  const extended = await running();
  await waitForChecks();
  assert.equal(await running(), extended);
  await page.reload();
  await expectText('running-entries', '作業');
  await expectText('file-name', 'plan.txt');
  await expectText('file-status', '自動で反映します');
  await waitForChecks();
  assert.equal(await running(), extended);
  await write('30分 会議');
  await expectText('running-entries', '会議');
  await expectValue('plan-text', '30分 会議'); // 予定の一覧とは別のメッセージで、後から変わる
  ok('ファイル: 開き直しても+5分を残し、変わったら自動で反映する');

  await write('30分 打ち合わせ\n0分 休憩');
  await expectText('file-problems', '2行目: 長さが0です');
  await expectText('file-status', '反映していません');
  assert.match(await running(), /会議/);
  assert.equal(await page.inputValue('#plan-text'), '30分 会議');
  await page.screenshot({ path: join(ROOT, 'test-results/file-error.png'), fullPage: true });
  await write('');
  await expectText('file-problems', '予定が書かれていません');
  await page.evaluate(async () => (await navigator.storage.getDirectory()).removeEntry('plan.txt'));
  await expectText('file-problems', '見つかりません');
  assert.match(await running(), /会議/);
  await write('30分 打ち合わせ');
  await expectText('running-entries', '打ち合わせ');
  await expectText('file-status', '自動で反映します');
  assert.equal(await page.textContent('#file-problems'), '');
  ok('ファイル: 間違い、空、消えたときは今の予定を続けて理由を出し、直ったら反映する');

  await click('stop');
  await expectIdle();
  await waitForChecks();
  await expectIdle();
  ok('ファイル: 停止した後、変わっていないファイルを反映しない');

  await write('30分 執筆');
  await expectText('running-entries', '執筆');
  setWorker('prompt');
  await page.reload();
  await page.waitForSelector('#allow-file:visible');
  await expectText('file-status', '許可が切れています');
  await expectText('running-entries', '執筆');
  await write('30分 校正');
  await waitForChecks();
  assert.match(await running(), /執筆/);
  await page.screenshot({ path: join(ROOT, 'test-results/file-permission.png'), fullPage: true });
  await page.evaluate(() => { window.nextPermission = 'denied'; });
  const top = async (id) => (await page.locator(`#${id}`).boundingBox()).y;
  assert.ok(await top('allow-file') < await top('extend'), '許可のボタンが、予定のボタンより下にある');
  await click('allow-file');
  await expectText('allow-message', '許可されませんでした');
  assert.ok(await page.isVisible('#allow-file'));
  await page.evaluate(() => { window.nextPermission = 'granted'; });
  await click('allow-file');
  await expectText('running-entries', '校正');
  await page.waitForSelector('#allow-file', { state: 'hidden' });
  assert.equal(await page.textContent('#allow-message'), '');
  assert.equal(await page.evaluate(() => window.requestedMode), 'read');
  ok('ファイル: 許可が切れても予定を続け、許可すると変更を反映する');

  await click('drop-file');
  await expectText('file-name', '選んでいません');
  assert.ok(await page.isHidden('#drop-file'));
  await write('30分 推敲');
  await waitForChecks();
  assert.match(await running(), /校正/);
  await page.reload();
  await expectText('running-entries', '校正');
  await page.waitForSelector('#choose-file:enabled');
  await expectText('file-name', '選んでいません');
  assert.deepEqual(errors, []);
  ok('ファイル: 使うのをやめても予定は続き、開き直しても使わない。コンソールのエラーなし');
  await done();

  const old = await open(server, () => { delete window.showOpenFilePicker; });
  await old.expectText('file-name', 'このブラウザでは予定ファイルを使えません');
  assert.ok(await old.page.isDisabled('#choose-file'));
  await old.expectText('toggle', '開始');
  await old.page.fill('#plan-text', '30分 作業');
  await old.click('confirm-plan');
  await old.expectText('running-entries', '作業');
  assert.deepEqual(old.errors, []);
  ok('ファイル: 選ぶ機能がないブラウザでは文で伝え、貼り付けは使える');
  await old.done();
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
  const checks = { plain: checkPlainPage, broken: checkBrokenFiles, theme: checkTheme, monitor: checkWithFakes, plan: checkPlan, file: checkFile };
  const names = process.argv.slice(2);
  for (const name of names.length > 0 ? names : Object.keys(checks)) await checks[name]();
} finally {
  await browser.close();
}
