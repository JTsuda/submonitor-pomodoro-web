// 隠れたタブではページのタイマーが遅くなるので、毎秒の更新から送信までをこのWorkerで行う。

import { H264Encoder, UnsupportedError } from './encoder.js';
import { Monitor, SendStats, isMonitor } from './monitor.js';
import { PlanFile } from './plan-file.js';
import { screenOf } from './plan.js';
import { HEIGHT, WIDTH, drawScreen, loadFonts } from './screen.js';
import { Session } from './session.js';

const FILE_CHECK_MS = 3000;

const newCanvas = () =>
  new OffscreenCanvas(WIDTH, HEIGHT).getContext('2d', { alpha: false, willReadFrequently: true });
const screen = newCanvas();
const finalScreen = newCanvas();
const encoder = new H264Encoder(WIDTH, HEIGHT);
const stats = new SendStats();
const session = new Session((notice) => postMessage({ type: 'notice', ...notice }));

let preview = null;
let themeMode = 'auto';
let timer = 0;

/* ---- 変換。VideoEncoderは1つなので、順番に使う ---- */

let encoding = Promise.resolve();

function encode(context) {
  const rgba = context.getImageData(0, 0, WIDTH, HEIGHT).data;
  const timeMs = performance.now();
  const result = encoding.then(() => encoder.encode(rgba, timeMs));
  encoding = result.catch(() => {});
  return result;
}

/* ---- モニター ---- */

const monitor = new Monitor({
  findDevice: async () => (await navigator.usb.getDevices()).find(isMonitor) ?? null,
  getFormat: () => encode(screen),
  onStatus(status, detail) {
    if (status === 'connected') {
      stats.restart();
      sendScreen();
    }
    postMessage({ type: 'monitor', status, detail });
  },
  onSent(now) {
    stats.add(now);
    postMessage({ type: 'stats', sent: stats.sent, maxGapMs: stats.maxGapMs });
  },
});

let sending = false;
let sendAgain = false;

// 変換が1秒で終わらなければ、途中の画像は飛ばして、終わった時点の最新の画面を送る。
async function sendScreen() {
  if (sending) {
    sendAgain = true;
    return;
  }
  sending = true;
  try {
    do {
      sendAgain = false;
      monitor.send(await encode(screen));
    } while (sendAgain && monitor.status === 'connected');
  } catch (error) {
    postMessage({ type: 'monitor', status: monitor.status, detail: `変換に失敗: ${error.message}` });
  } finally {
    sending = false;
  }
}

async function disconnect() {
  let finalFrame = null;
  if (monitor.status === 'connected') {
    const now = Date.now();
    drawScreen(finalScreen, { now, ...screenOf(session.state, now), themeMode, disconnected: true });
    // 変換できなくても、機器は閉じる。
    finalFrame = await encode(finalScreen).catch(() => null);
  }
  await monitor.disconnect(finalFrame);
}

async function startMonitor() {
  if (!navigator.usb) {
    postMessage({ type: 'monitor', status: 'unsupported', detail: 'WebUSBがない' });
    return;
  }
  try {
    await encode(screen);
  } catch (error) {
    if (error instanceof UnsupportedError) {
      postMessage({ type: 'monitor', status: 'unsupported', detail: error.message });
      return;
    }
    // 一時的な失敗なら、接続のときにもう一度試す。
  }
  monitor.connect();
}

/* ---- 毎秒の更新 ---- */

let posted = {};

// 予定は、状態が同じでも今の区間が変わる。
function postState(now) {
  const { state } = session;
  const current = session.currentEntry(now);
  if (posted.state === state && posted.current === current) return;
  posted = { state, current };
  postMessage({ type: 'state', state, current });
}

function update() {
  clearTimeout(timer);
  const now = Date.now();
  session.advance(now);
  postState(now);
  drawScreen(screen, { now, ...screenOf(session.state, now), themeMode });
  preview?.drawImage(screen.canvas, 0, 0);
  if (monitor.status === 'connected') sendScreen();
  timer = setTimeout(update, 1000 - (Date.now() % 1000));
}

/* ---- 予定ファイル ---- */

const planFile = new PlanFile({
  onApply({ entries, text, version }) {
    session.startPlan(entries, Date.now());
    // 予定を先に伝える。逆だと、間でページが閉じたときに、予定だけがなくなる。
    update();
    postMessage({ type: 'file-applied', text, version });
  },
  onStatus: ({ status, problems }) => postMessage({ type: 'file-status', status, problems }),
});
setInterval(() => planFile.check(Date.now()), FILE_CHECK_MS);

async function init(canvas) {
  preview = canvas.getContext('2d', { alpha: false });
  try {
    await loadFonts(self.fonts);
  } catch (error) {
    // 代わりのフォントでも時刻は読めるので、止めない。
    console.warn('フォントを読み込めない', error);
  }
  update();
  await startMonitor();
}

const ACTIONS = {
  init(data) {
    themeMode = data.themeMode;
    session.minutes = data.minutes;
    if (data.entries) session.startPlan(data.entries, Date.now());
    return init(data.canvas);
  },
  theme(data) {
    themeMode = data.themeMode;
    update();
  },
  minutes(data) {
    session.minutes = data.minutes;
  },
  toggle() {
    session.toggle(Date.now());
    update();
  },
  stop() {
    session.stop();
    update();
  },
  plan(data) {
    session.startPlan(data.entries, Date.now());
    update();
  },
  extend() {
    session.extend(Date.now());
    update();
  },
  skip() {
    session.skip(Date.now());
    update();
  },
  file(data) {
    planFile.use(data.handle, data.applied);
    return planFile.check(Date.now());
  },
  'check-file': () => planFile.check(Date.now()),
  connect: () => monitor.connect(),
  disconnect,
};

self.onmessage = ({ data }) => ACTIONS[data.type](data);
