// 状態は4つ。
//   { status: 'idle' }
//   { status: 'running', kind, endsAt }      endsAt: 終了時刻（ミリ秒）
//   { status: 'paused', kind, remaining }    remaining: 残り時間（ミリ秒）
//   { status: 'finished', kind, finishedAt } finishedAt: 終わるはずだった時刻（ミリ秒）
// kind は 'focus' か 'break'。

const MINUTE = 60_000;

export const DURATION = { focus: 25 * MINUTE, break: 5 * MINUTE };
export const IDLE = Object.freeze({ status: 'idle' });

const start = (kind, now) => ({ status: 'running', kind, endsAt: now + DURATION[kind] });

export function advance(state, now) {
  if (state.status === 'running' && now >= state.endsAt) {
    return { status: 'finished', kind: state.kind, finishedAt: state.endsAt };
  }
  return state;
}

/** 開始・一時停止・再開のボタン。 */
export function toggle(state, now) {
  const current = advance(state, now);
  // 画面がまだ進行中のうちに押された。次の区間を勝手に始めず、終わりだけを伝える。
  if (current !== state) return current;
  switch (state.status) {
    case 'idle':
      return start('focus', now);
    case 'running':
      return { status: 'paused', kind: state.kind, remaining: remainingMs(state, now) };
    case 'paused':
      return { status: 'running', kind: state.kind, endsAt: now + state.remaining };
    case 'finished':
      return start(state.kind === 'focus' ? 'break' : 'focus', now);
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
  return Math.min(DURATION[state.kind], Math.max(0, state.endsAt - now));
}
