// 状態は4つ。
//   { status: 'idle' }
//   { status: 'running', kind, endsAt, length }   endsAt: 終了時刻（ミリ秒）
//   { status: 'paused', kind, remaining, length } remaining: 残り時間（ミリ秒）
//   { status: 'finished', kind, finishedAt }      finishedAt: 終わるはずだった時刻（ミリ秒）
// kind は 'focus' か 'break'。length は区間の長さ（ミリ秒）で、途中で分数の設定を変えても動かない。

const MINUTE = 60_000;

export const DEFAULT_MINUTES = Object.freeze({ focus: 25, break: 5 });
export const IDLE = Object.freeze({ status: 'idle' });

function start(kind, now, minutes) {
  const length = minutes[kind] * MINUTE;
  return { status: 'running', kind, endsAt: now + length, length };
}

export function advance(state, now) {
  if (state.status === 'running' && now >= state.endsAt) {
    return { status: 'finished', kind: state.kind, finishedAt: state.endsAt };
  }
  return state;
}

/** 開始・一時停止・再開のボタン。minutesは、次に始める区間の分数。 */
export function toggle(state, now, minutes = DEFAULT_MINUTES) {
  const current = advance(state, now);
  // 画面がまだ進行中のうちに押された。次の区間を勝手に始めず、終わりだけを伝える。
  if (current !== state) return current;
  switch (state.status) {
    case 'idle':
      return start('focus', now, minutes);
    case 'running':
      return { status: 'paused', kind: state.kind, remaining: remainingMs(state, now), length: state.length };
    case 'paused':
      return { status: 'running', kind: state.kind, endsAt: now + state.remaining, length: state.length };
    case 'finished':
      return start(state.kind === 'focus' ? 'break' : 'focus', now, minutes);
    default:
      throw new Error(`知らない状態: ${state.status}`);
  }
}

export function stop() {
  return IDLE;
}

/** 残り時間。PCの時計が戻されても、区間の長さは超えない。 */
export function remainingMs(state, now) {
  if (state.status === 'paused') return state.remaining;
  if (state.status !== 'running') return 0;
  return Math.min(state.length, Math.max(0, state.endsAt - now));
}
