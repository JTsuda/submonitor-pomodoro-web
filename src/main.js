import { deleteHandle, loadHandle, saveHandle } from './handle-store.js';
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

function listProblems(list, problems) {
  list.replaceChildren(...problems.map(({ line, reason }) => Object.assign(
    document.createElement('li'), { textContent: line === null ? `${reason}。` : `${line}行目: ${reason}。` },
  )));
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
  listProblems(element('plan-errors'), shownErrors);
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

/* ---- 予定ファイル ---- */

const chooseFileButton = element('choose-file');
const allowFileButton = element('allow-file');
const dropFileButton = element('drop-file');
const FILE_TEXT = {
  applied: 'ファイルが変わると、自動で反映します。',
  unchanged: 'ファイルが変わると、自動で反映します。',
  rejected: '反映していません。今の状態を続け、ファイルの確認も続けます。',
  permission: '読み取りの許可が切れています。ページの上のほうにある「読み取りを許可」を押すと、確認を再開します。',
};

let fileHandle = null;

function showFile() {
  const applied = JSON.parse(localStorage.getItem('appliedFile'));
  element('file-name').textContent = fileHandle ? `使っているファイル: ${fileHandle.name}` : 'ファイルを選んでいません。';
  let appliedText = '';
  if (fileHandle) {
    const date = applied && new Date(applied.at);
    appliedText = `最後に反映: ${date ? `${date.getMonth() + 1}月${date.getDate()}日 ${clockText(applied.at)}` : 'まだ'}`;
  }
  element('file-applied').textContent = appliedText;
  dropFileButton.hidden = !fileHandle;
}

function showFileStatus(status, problems = []) {
  element('file-status').textContent = FILE_TEXT[status] ?? '';
  listProblems(element('file-problems'), problems);
  // 予定は保存した分だけで動き続け、許可が切れたことに気づきにくいので、ページの上のほうに出す。
  element('file-permission').hidden = status !== 'permission';
}

function applyFile(text, version) {
  localStorage.setItem('appliedFile', JSON.stringify({ ...version, at: Date.now() }));
  localStorage.setItem('planText', text);
  planText.value = text;
  draftEdited = false;
  showDraft();
  showFile();
}

function useFile(handle) {
  fileHandle = handle;
  worker.postMessage({ type: 'file', handle, applied: JSON.parse(localStorage.getItem('appliedFile')) });
  showFile();
  showFileStatus(null);
}

chooseFileButton.onclick = async () => {
  let handle;
  try {
    [handle] = await window.showOpenFilePicker({
      types: [{ description: '予定ファイル', accept: { 'text/plain': ['.txt'] } }],
      excludeAcceptAllOption: true,
    });
  } catch (error) {
    // 選ばずに閉じたときは、今のファイルを使い続ける。
    if (error.name !== 'AbortError') element('file-message').textContent = 'ファイルを選べませんでした。もう一度押してください。';
    return;
  }
  element('file-message').textContent = '';
  askNotification();
  localStorage.removeItem('appliedFile');
  useFile(handle);
  await saveHandle(handle).catch(() => {
    element('file-message').textContent = 'ファイルの選択を保存できませんでした。ページを開き直したら、選び直してください。';
  });
};

allowFileButton.onclick = async () => {
  const permission = await fileHandle.requestPermission({ mode: 'read' }).catch(() => 'denied');
  element('allow-message').textContent = permission === 'granted'
    ? '' : '許可されませんでした。もう一度押すか、ファイルを選び直してください。';
  worker.postMessage({ type: 'check-file' });
};

dropFileButton.onclick = async () => {
  localStorage.removeItem('appliedFile');
  useFile(null);
  element('file-message').textContent = '';
  await deleteHandle().catch(() => {
    element('file-message').textContent = 'ファイルの選択を消せませんでした。ページを開き直すと、また使います。';
  });
};

async function startFile() {
  if (!('showOpenFilePicker' in window)) {
    element('file-name').textContent = 'このブラウザでは予定ファイルを使えません。上の欄への貼り付けは使えます。';
    return;
  }
  const handle = await loadHandle().catch(() => null);
  if (handle) useFile(handle);
  else showFile();
  chooseFileButton.disabled = false;
}
startFile();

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
  else if (data.type === 'file-applied') {
    if (fileHandle) applyFile(data.text, data.version);
  } else if (data.type === 'file-status') {
    if (fileHandle) showFileStatus(data.status, data.problems);
  } else if (data.type === 'stats') {
    element('sent').textContent = `${data.sent}枚`;
    element('max-gap').textContent = `${(data.maxGapMs / 1000).toFixed(2)}秒`;
  }
};
worker.onerror = () => {
  element('monitor-status').textContent = 'ページを動かせませんでした。Ctrl+Shift+Rで読み込み直してください。';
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
