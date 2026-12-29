import { USB_FILTER, isMonitor } from './monitor.js';
import { parsePlan, promptForAi } from './plan-text.js';
import { clockText } from './plan.js';
import { DEFAULT_MINUTES } from './pomodoro.js';

const element = (id) => document.getElementById(id);
const toggleButton = element('toggle');
const stopButton = element('stop');
const monitorButton = element('monitor');
const themeChoices = element('theme');
const extendButton = element('extend');
const skipButton = element('skip');
const minuteInputs = { focus: element('focus-minutes'), break: element('break-minutes') };
const planText = element('plan-text');
const confirmButton = element('confirm-plan');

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

let state = { status: 'idle' };
let monitorStatus = 'loading';

const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
const canvas = element('screen').transferControlToOffscreen();
const themeMode = localStorage.getItem('theme') ?? 'auto';
themeChoices.querySelector(`[value="${themeMode}"]`).checked = true;
const minutes = { ...DEFAULT_MINUTES, ...JSON.parse(localStorage.getItem('minutes')) };
for (const [kind, input] of Object.entries(minuteInputs)) input.value = minutes[kind];
planText.value = localStorage.getItem('planText') ?? '';
const savedEntries = JSON.parse(localStorage.getItem('plan'));
worker.postMessage({ type: 'init', canvas, themeMode, minutes, entries: savedEntries }, [canvas]);

/** つながっているか、つなごうとしている間は「切断」になる。 */
const canConnect = () => ['disconnected', 'not-found'].includes(monitorStatus);

function showState(next, current) {
  const planEnded = state.status === 'plan' && next.status !== 'plan';
  state = next;
  const isPlan = state.status === 'plan';
  if (isPlan) localStorage.setItem('plan', JSON.stringify(state.entries));
  else localStorage.removeItem('plan');

  toggleButton.hidden = isPlan;
  extendButton.hidden = !isPlan;
  skipButton.hidden = !isPlan;
  if (!isPlan) toggleButton.textContent = TOGGLE_LABEL[state.status];
  toggleButton.disabled = false;
  extendButton.disabled = current < 0;
  themeChoices.disabled = false;
  stopButton.disabled = state.status === 'idle';

  element('running-plan').hidden = !isPlan;
  if (isPlan) listEntries(element('running-entries'), state.entries, current);
  if (planEnded) draftEdited = true;
  isReady = true;
  showDraft();
}

/* ---- 予定 ---- */

function listEntries(list, entries, current = -1) {
  list.replaceChildren(...entries.map(({ kind, name, start, end }, i) => {
    const item = document.createElement('li');
    const cells = [`${clockText(start)}–${clockText(end)}`, KIND_LABEL[kind], name];
    item.append(...cells.map((text) => Object.assign(document.createElement('span'), { textContent: text })));
    if (i === current) item.setAttribute('aria-current', 'true');
    return item;
  }));
}

let isReady = false;
// 確定したままの文の読み取り結果は、動いている予定の一覧と紛らわしいので出さない。
// 間違いも出さない。「+5分」で延ばすと、進行中でも文の時刻は全部過ぎることがある。
let draftEdited = savedEntries === null;
let shownDraft = '';

/** 入力欄の読み取り結果を出す。時刻が進むと結果が変わるので、毎秒呼ぶ。 */
function showDraft() {
  const { entries, errors } = parsePlan(planText.value, Date.now());
  confirmButton.disabled = !isReady || errors.length > 0 || entries.length === 0;
  const isConfirmed = state.status === 'plan' && !draftEdited;
  const shownEntries = isConfirmed ? [] : entries;
  const shownErrors = isConfirmed ? [] : errors;
  const draft = JSON.stringify([shownEntries, shownErrors]);
  if (draft === shownDraft) return;
  shownDraft = draft;
  listEntries(element('draft-entries'), shownEntries);
  element('plan-errors').replaceChildren(...shownErrors.map(({ line, reason }) => Object.assign(
    document.createElement('li'), { textContent: line === null ? `${reason}。` : `${line}行目: ${reason}。` },
  )));
}
setInterval(showDraft, 1000);

planText.oninput = () => {
  localStorage.setItem('planText', planText.value);
  draftEdited = true;
  showDraft();
};

confirmButton.onclick = () => {
  const { entries, errors } = parsePlan(planText.value, Date.now());
  if (errors.length > 0) {
    showDraft();
    return;
  }
  askNotification();
  draftEdited = false;
  worker.postMessage({ type: 'plan', entries });
};
extendButton.onclick = () => worker.postMessage({ type: 'extend' });
skipButton.onclick = () => worker.postMessage({ type: 'skip' });

element('copy-prompt').onclick = async () => {
  let message = 'コピーしました。AIに貼り、最後に予定に入れたいことを書いてください。';
  try {
    await navigator.clipboard.writeText(promptForAi(Date.now()));
  } catch {
    message = 'コピーできませんでした。もう一度押してください。';
  }
  element('copy-status').textContent = message;
};

/* ---- ポモドーロの分数 ---- */

for (const [kind, input] of Object.entries(minuteInputs)) {
  input.onchange = () => {
    if (input.checkValidity()) {
      minutes[kind] = input.valueAsNumber;
      localStorage.setItem('minutes', JSON.stringify(minutes));
      worker.postMessage({ type: 'minutes', minutes });
      element('minutes-status').textContent = '';
    } else {
      element('minutes-status').textContent = `${KIND_LABEL[kind]}は1から180の整数にしてください。${minutes[kind]}分に戻しました。`;
    }
    input.value = minutes[kind];
  };
}

/* ---- モニターと通知 ---- */

function showMonitor(status, detail = '') {
  monitorStatus = status;
  element('monitor-status').textContent = MONITOR_TEXT[status];
  if (detail) element('detail').textContent = detail;
  monitorButton.textContent = canConnect() || status === 'unsupported' || status === 'loading'
    ? 'モニターをつなぐ' : '切断';
  monitorButton.disabled = ['loading', 'unsupported', 'disconnecting'].includes(status);
}

function askNotification() {
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
}

function notify(title, body) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const notification = new Notification(title, { body });
  notification.onclick = () => {
    window.focus();
    notification.close();
  };
}

worker.onmessage = ({ data }) => {
  if (data.type === 'state') showState(data.state, data.current);
  else if (data.type === 'monitor') showMonitor(data.status, data.detail);
  else if (data.type === 'notice') notify(data.title, data.body);
  else if (data.type === 'stats') {
    element('sent').textContent = `${data.sent}枚`;
    element('max-gap').textContent = `${(data.maxGapMs / 1000).toFixed(2)}秒`;
  }
};
worker.onerror = () => {
  element('monitor-status').textContent = 'ページを動かせませんでした。Windows版のChromeで開き直してください。';
};

toggleButton.onclick = () => {
  if (state.status === 'idle') askNotification();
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
