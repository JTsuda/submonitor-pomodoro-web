// 進行中の予定。状態は { status: 'plan', entries } で、entriesは時刻の順に並び、重ならない。
// 今の区間は覚えておかず、毎回、今の時刻から決める。

import { IDLE } from './pomodoro.js';

const EXTENSION = 5 * 60_000;

export const startPlan = (entries) => ({ status: 'plan', entries });

/** 今の区間と次の区間の番号。なければ-1。空き時間ではcurrentが-1になる。 */
export function positionAt(entries, now) {
  return {
    current: entries.findIndex(({ start, end }) => start <= now && now < end),
    next: entries.findIndex(({ start }) => start > now),
  };
}

export const advancePlan = (state, now) => (now >= state.entries.at(-1).end ? IDLE : state);

/** 「+5分」。 */
export function extendPlan(state, now) {
  const { current } = positionAt(state.entries, now);
  if (current < 0) return state;
  const entries = [...state.entries];
  entries[current] = { ...entries[current], end: entries[current].end + EXTENSION };
  for (let i = current + 1; i < entries.length; i++) {
    const overlap = entries[i - 1].end - entries[i].start;
    if (overlap <= 0) break;
    entries[i] = { ...entries[i], start: entries[i].start + overlap, end: entries[i].end + overlap };
  }
  return startPlan(entries);
}

/** 「次へ」。 */
export function skipPlan(state, now) {
  const { current, next } = positionAt(state.entries, now);
  if (next < 0) return IDLE;
  return startPlan(state.entries.map((entry, i) => {
    if (i === current) return { ...entry, end: now };
    if (i === next) return { ...entry, start: now };
    return entry;
  }));
}

/** 時刻の表示。 */
export function clockText(time) {
  const date = new Date(time);
  return [date.getHours(), date.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':');
}

/**
 * 前に見た時刻から今までに区間が変わっていれば、通知の文を返す。変わっていなければnull。
 * 複数の区間を過ぎていても1つにまとめる。
 */
export function planNotice(entries, seenAt, now) {
  const passed = (time) => seenAt < time && time <= now;
  const ended = entries.findLast(({ end }) => passed(end));
  if (!ended && !entries.some(({ start }) => passed(start))) return null;

  const { current, next } = positionAt(entries, now);
  if (current >= 0) {
    const { name, end } = entries[current];
    return ended
      ? { title: `${ended.name}おわり`, body: `次は「${name}」、${clockText(end)}まで。` }
      : { title: `「${name}」の時間です`, body: `${clockText(end)}まで。` };
  }
  if (next >= 0) {
    const { name, start, end } = entries[next];
    return { title: `${ended.name}おわり`, body: `次は「${name}」、${clockText(start)}から${clockText(end)}まで。` };
  }
  return { title: `${ended.name}おわり`, body: '予定は全部終わりました。' };
}

/** 状態を、drawScreenに渡す外周と、時計の下の2行にする。 */
export function screenOf(state, now) {
  if (state.status !== 'plan') return { pomodoro: state };
  const { current, next } = positionAt(state.entries, now);
  if (current >= 0) {
    const { kind, name, start, end } = state.entries[current];
    return {
      pomodoro: { status: 'running', kind, endsAt: end, length: end - start },
      note: { name, time: `${clockText(end)}まで`, active: true },
    };
  }
  if (next < 0) return { pomodoro: IDLE };
  const { name, start } = state.entries[next];
  return { pomodoro: IDLE, note: { name, time: `${clockText(start)}から`, active: false } };
}
