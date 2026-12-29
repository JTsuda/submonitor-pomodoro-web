// 待たずに時間を進めるタイマー。
export class FakeTimers {
  #now = 1000;
  #nextId = 1;
  #tasks = new Map();

  now = () => this.#now;

  setTimeout = (callback, ms) => {
    const id = this.#nextId++;
    this.#tasks.set(id, { callback, at: this.#now + ms });
    return id;
  };

  clearTimeout = (id) => { this.#tasks.delete(id); };

  async advance(ms) {
    const end = this.#now + ms;
    await settle();
    for (;;) {
      const next = [...this.#tasks].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      this.#tasks.delete(next[0]);
      this.#now = next[1].at;
      next[1].callback();
      await settle();
    }
    this.#now = end;
    await settle();
  }
}

/** 済んでいるPromiseの続きを、全部動かす。 */
export async function settle() {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => { setImmediate(resolve); });
}
