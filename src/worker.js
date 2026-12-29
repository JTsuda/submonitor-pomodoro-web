// 隠れたタブではページのタイマーが遅くなるので、毎秒の更新から送信までをこのWorkerで行う。

import { H264Encoder, UnsupportedError } from './encoder.js';
import { Monitor, SendStats, isMonitor } from './monitor.js';
import { IDLE, advance, stop, toggle } from './pomodoro.js';
import { HEIGHT, WIDTH, drawScreen, loadFonts } from './screen.js';

const newCanvas = () =>
  new OffscreenCanvas(WIDTH, HEIGHT).getContext('2d', { alpha: false, willReadFrequently: true });
const screen = newCanvas();
const finalScreen = newCanvas();
const encoder = new H264Encoder(WIDTH, HEIGHT);
const stats = new SendStats();

let preview = null;
let pomodoro = IDLE;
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
    drawScreen(finalScreen, { now: Date.now(), pomodoro, themeMode, disconnected: true });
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

function setPomodoro(next) {
  if (next === pomodoro) return;
  const justFinished = pomodoro.status === 'running' && next.status === 'finished';
  pomodoro = next;
  postMessage({ type: 'pomodoro', state: pomodoro });
  if (justFinished) postMessage({ type: 'finished', kind: pomodoro.kind });
}

function update() {
  clearTimeout(timer);
  const now = Date.now();
  setPomodoro(advance(pomodoro, now));
  drawScreen(screen, { now, pomodoro, themeMode });
  preview?.drawImage(screen.canvas, 0, 0);
  if (monitor.status === 'connected') sendScreen();
  timer = setTimeout(update, 1000 - (Date.now() % 1000));
}

async function init(canvas) {
  preview = canvas.getContext('2d', { alpha: false });
  try {
    await loadFonts(self.fonts);
  } catch (error) {
    // 代わりのフォントでも時刻は読めるので、止めない。
    console.warn('フォントを読み込めない', error);
  }
  postMessage({ type: 'pomodoro', state: pomodoro });
  update();
  await startMonitor();
}

const ACTIONS = {
  init(data) {
    themeMode = data.themeMode;
    return init(data.canvas);
  },
  theme(data) {
    themeMode = data.themeMode;
    update();
  },
  toggle() {
    setPomodoro(toggle(pomodoro, Date.now()));
    update();
  },
  stop() {
    setPomodoro(stop());
    update();
  },
  connect: () => monitor.connect(),
  disconnect,
};

self.onmessage = ({ data }) => ACTIONS[data.type](data);
