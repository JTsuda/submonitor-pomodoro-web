// 時計、ポモドーロ、予定のどれか1つを動かす。時計はポモドーロのidleで表す。

import { advancePlan, extendPlan, planNotice, positionAt, skipPlan, startPlan } from './plan.js';
import { DEFAULT_MINUTES, IDLE, advance, stop, toggle } from './pomodoro.js';

export class Session {
  state = IDLE;
  /** 次に始める区間の分数。 */
  minutes = DEFAULT_MINUTES;
  #seenAt = 0; // 予定の区間が変わったかを、最後に確かめた時刻
  #onNotice;

  /** onNoticeは、区間が時刻どおりに終わったときに { title, body } で呼ぶ。 */
  constructor(onNotice) {
    this.#onNotice = onNotice;
  }

  /** 予定の今の区間の番号。空き時間と、予定でないときは-1。 */
  currentEntry(now) {
    return this.state.status === 'plan' ? positionAt(this.state.entries, now).current : -1;
  }

  /** 今の時刻まで進める。予定の区間が変わったらtrue。 */
  advance(now) {
    if (this.state.status !== 'plan') {
      this.#setPomodoro(advance(this.state, now));
      return false;
    }
    const notice = planNotice(this.state.entries, this.#seenAt, now);
    this.#seenAt = now;
    this.state = advancePlan(this.state, now);
    if (notice) this.#onNotice(notice);
    return notice !== null;
  }

  toggle(now) {
    if (this.state.status !== 'plan') this.#setPomodoro(toggle(this.state, now, this.minutes));
  }

  stop() {
    this.state = stop();
  }

  startPlan(entries, now) {
    this.state = advancePlan(startPlan(entries), now);
    this.#seenAt = now;
  }

  extend(now) {
    this.#changePlan(extendPlan, now);
  }

  skip(now) {
    this.#changePlan(skipPlan, now);
  }

  #changePlan(change, now) {
    // 画面がまだ前の区間のうちに押された。次の区間を延ばしたり飛ばしたりせず、進むだけにする。
    if (this.advance(now) || this.state.status !== 'plan') return;
    this.state = change(this.state, now);
  }

  #setPomodoro(next) {
    const justFinished = this.state.status === 'running' && next.status === 'finished';
    this.state = next;
    if (!justFinished) return;
    const { focus, break: rest } = this.minutes;
    this.#onNotice(next.kind === 'focus'
      ? { title: '集中おわり', body: `次は休憩${rest}分です。「次を開始」を押すと始まります。` }
      : { title: '休憩おわり', body: `次は集中${focus}分です。「次を開始」を押すと始まります。` });
  }
}
