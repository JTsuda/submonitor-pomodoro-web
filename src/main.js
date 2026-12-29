import { USB_FILTER, isMonitor } from './monitor.js';

const element = (id) => document.getElementById(id);
const toggleButton = element('toggle');
const stopButton = element('stop');
const monitorButton = element('monitor');
const themeChoices = element('theme');

const TOGGLE_LABEL = { idle: '開始', running: '一時停止', paused: '再開', finished: '次を開始' };
const KIND_LABEL = { focus: '集中', break: '休憩' };
const MONITOR_TEXT = {
  loading: '準備しています。',
  unsupported: 'このブラウザからはモニターに映せません。Windows版のChromeで開いてください。',
  disconnected: 'モニターとつながっていません。',
  'not-found': 'モニターが見つかりません。本体のスイッチを入れ、「モニターをつなぐ」で選んでください。',
  busy: 'モニターを開けません。ほかのプログラムが使用中のようです。閉じると自動でつながります。',
  connecting: 'モニターにつないでいます。',
  connected: 'モニターに映しています。',
  reconnecting: 'モニターにつなぎ直しています。',
  disconnecting: 'モニターを切り離しています…',
};

let pomodoro = { status: 'idle' };
let monitorStatus = 'loading';

const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
const canvas = element('screen').transferControlToOffscreen();
const themeMode = localStorage.getItem('theme') ?? 'auto';
themeChoices.querySelector(`[value="${themeMode}"]`).checked = true;
worker.postMessage({ type: 'init', canvas, themeMode }, [canvas]);

/** つながっているか、つなごうとしている間は「切断」になる。 */
const canConnect = () => ['disconnected', 'not-found'].includes(monitorStatus);

function showPomodoro(state) {
  pomodoro = state;
  toggleButton.textContent = TOGGLE_LABEL[state.status];
  toggleButton.disabled = false;
  themeChoices.disabled = false;
  stopButton.disabled = state.status === 'idle';
}

function showMonitor(status, detail = '') {
  monitorStatus = status;
  element('monitor-status').textContent = MONITOR_TEXT[status];
  if (detail) element('detail').textContent = detail;
  monitorButton.textContent = canConnect() || status === 'unsupported' || status === 'loading'
    ? 'モニターをつなぐ' : '切断';
  monitorButton.disabled = ['loading', 'unsupported', 'disconnecting'].includes(status);
}

function notify(kind) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const next = kind === 'focus' ? '次は休憩5分です。' : '次は集中25分です。';
  const notification = new Notification(`${KIND_LABEL[kind]}おわり`, {
    body: `${next}「次を開始」を押すと始まります。`,
  });
  notification.onclick = () => {
    window.focus();
    notification.close();
  };
}

worker.onmessage = ({ data }) => {
  if (data.type === 'pomodoro') showPomodoro(data.state);
  else if (data.type === 'monitor') showMonitor(data.status, data.detail);
  else if (data.type === 'finished') notify(data.kind);
  else if (data.type === 'stats') {
    element('sent').textContent = `${data.sent}枚`;
    element('max-gap').textContent = `${(data.maxGapMs / 1000).toFixed(2)}秒`;
  }
};
worker.onerror = () => {
  element('monitor-status').textContent = 'ページを動かせませんでした。Windows版のChromeで開き直してください。';
};

toggleButton.onclick = () => {
  if (pomodoro.status === 'idle' && 'Notification' in window && Notification.permission === 'default') {
    Notification.requestPermission();
  }
  worker.postMessage({ type: 'toggle' });
};
stopButton.onclick = () => worker.postMessage({ type: 'stop' });

themeChoices.onchange = ({ target }) => {
  localStorage.setItem('theme', target.value);
  worker.postMessage({ type: 'theme', themeMode: target.value });
};

monitorButton.onclick = async () => {
  if (!canConnect()) {
    worker.postMessage({ type: 'disconnect' });
    return;
  }
  try {
    const known = (await navigator.usb.getDevices()).some(isMonitor);
    if (!known) await navigator.usb.requestDevice({ filters: [USB_FILTER] });
    worker.postMessage({ type: 'connect' });
  } catch (error) {
    // 選ばずに閉じたときもここに来る。
    showMonitor('not-found', error.name === 'NotFoundError' ? '' : error.message);
  }
};
