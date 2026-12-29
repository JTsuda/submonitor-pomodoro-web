import * as protocol from './protocol.js';

export const USB_FILTER = { vendorId: 0x05ac, productId: 0x12ad };

const RETRY_MS = 2000;
const REPLY_TIMEOUT_MS = 3000;
const WRITE_TIMEOUT_MS = 5000;
const CLOSE_TIMEOUT_MS = 2000;
const HPD1_WAIT_MS = 300;
const READ_SIZE = 16384;

// 返事と時間軸に付ける値。モニターはそのまま使うだけなので、値に意味はない。
const AUDIO_CLOCK = 0x1001n;
const VIDEO_CLOCK = 0x1002n;
const TIMEBASE = 0x1003n;

export const systemTimers = {
  now: () => performance.now(),
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (id) => clearTimeout(id),
};

export const isMonitor = (device) =>
  device.vendorId === USB_FILTER.vendorId && device.productId === USB_FILTER.productId;

const sameBytes = (a, b) => a?.length === b?.length && a.every((byte, i) => byte === b[i]);

class BusyError extends Error {}

function findInterface(device) {
  for (const { interfaceNumber, alternates } of device.configuration?.interfaces ?? []) {
    for (const alternate of alternates) {
      const { interfaceClass, interfaceSubclass, interfaceProtocol, endpoints } = alternate;
      if (interfaceClass !== 0xff || interfaceSubclass !== 0x2a || interfaceProtocol !== 0xff) continue;
      const bulk = (direction) =>
        endpoints.find((e) => e.type === 'bulk' && e.direction === direction)?.endpointNumber;
      const input = bulk('in');
      const output = bulk('out');
      if (input === undefined || output === undefined) continue;
      return { interfaceNumber, alternateSetting: alternate.alternateSetting, input, output };
    }
  }
  throw new Error('映像用のインターフェースがない');
}

/** 1回の接続。失敗したら使い捨て、次の接続では新しく作る。 */
class Session {
  #device;
  #timers;
  #nextCorrelationId;
  #onSent;
  #endpoints;
  #opened = false;
  #splitter = new protocol.PacketSplitter();
  #inbox = [];
  #waiters = new Set();
  #handshaking = true;
  #stopped;
  #stop;
  #isStopped = false;
  #videoRef;
  #startedAt;
  #sentAvcC = null;
  #pending = null;
  #sending = false;
  #sendLoop = Promise.resolve();
  #finishing = false;

  constructor({ device, timers, correlationId, onSent }) {
    this.#device = device;
    this.#timers = timers;
    this.#nextCorrelationId = correlationId;
    this.#onSent = onSent;
    this.#stopped = new Promise((_, reject) => {
      this.#stop = (error) => {
        this.#isStopped = true;
        reject(error);
      };
    });
    this.#stopped.catch(() => {});
  }

  /** 通信が終わるまで待つ。必ず失敗として終わる。 */
  get stopped() { return this.#stopped; }

  end() { this.#stop(new Error('切断した')); }

  async open() {
    try {
      await this.#device.open();
      this.#opened = true;
      const found = findInterface(this.#device);
      this.#endpoints = found;
      await this.#device.claimInterface(found.interfaceNumber);
      if (found.alternateSetting !== 0) {
        await this.#device.selectAlternateInterface(found.interfaceNumber, found.alternateSetting);
      }
    } catch (error) {
      // 使用中のとき、openかclaimInterfaceのどちらで失敗するかはOSによって違う。
      if (['SecurityError', 'NetworkError', 'InvalidStateError'].includes(error?.name)) {
        throw new BusyError(error.message);
      }
      throw error;
    }
    if (this.#isStopped) await this.#stopped;
    this.#readForever();
  }

  /** docs/monitor-usb.md の「送る順番」の1から9。 */
  async handshake(format) {
    await this.#write(protocol.ping());

    await this.#request((id) => protocol.cwpa(id, AUDIO_CLOCK));
    await this.#limit(new Promise((resolve) => this.#timers.setTimeout(resolve, HPD1_WAIT_MS)));
    await this.#receive((packet) => packet.type === 'asyn' && packet.kind === 'hpd1', 'hpd1');

    this.#videoRef = await this.#requestClock((id) => protocol.cvrp(id, VIDEO_CLOCK, format), 'cvrp');
    await this.#write(protocol.setProperty(this.#videoRef, 'ObeyEmptyMediaMarkers', true));
    await this.#write(protocol.setProperty(this.#videoRef, 'RenderEmptyMedia', false));
    const clock = await this.#requestClock((id) => protocol.clok(this.#videoRef, id), 'clok');
    await this.#request((id) => protocol.requestTime(clock, id));
    await this.#write(protocol.tbas(this.#videoRef, TIMEBASE));
    await this.#write(protocol.tjmp(this.#videoRef));
    await this.#write(protocol.srat(this.#videoRef));

    this.#handshaking = false;
    this.#inbox = [];
    this.#startedAt = this.#timers.now();
  }

  /** まだ送っていない画像があれば、捨てて置き換える。 */
  send(frame) {
    if (this.#finishing || this.#isStopped) return;
    this.#queue(frame);
  }

  /** 最後の1枚を送り終えるまで待つ。 */
  async finish(frame) {
    this.#finishing = true;
    this.#queue(frame);
    await this.#sendLoop;
  }

  async close() {
    this.end();
    if (!this.#opened) return;
    try {
      await this.#withTimeout(this.#device.close(), CLOSE_TIMEOUT_MS, '機器を閉じられない');
    } catch {
      // 抜けた機器は閉じられないことがある。次の接続には影響しない。
    }
  }

  #queue(frame) {
    this.#pending = frame;
    if (!this.#sending) this.#sendLoop = this.#sendPending();
  }

  async #sendPending() {
    this.#sending = true;
    try {
      while (this.#pending && !this.#isStopped) {
        const frame = this.#pending;
        this.#pending = null;
        const isNewFormat = !sameBytes(frame.avcC, this.#sentAvcC);
        await this.#write(protocol.feed(this.#videoRef, {
          ...frame,
          pts: BigInt(Math.round(Math.max(0, frame.timeMs - this.#startedAt) * 1e6)),
          format: isNewFormat ? frame : null,
        }));
        this.#sentAvcC = frame.avcC;
        this.#onSent(this.#timers.now());
      }
    } catch (error) {
      this.#stop(error);
    } finally {
      this.#sending = false;
    }
  }

  async #write(bytes) {
    const result = await this.#limit(
      this.#device.transferOut(this.#endpoints.output, bytes), WRITE_TIMEOUT_MS, '送信が終わらない');
    if (result.status !== 'ok' || result.bytesWritten !== bytes.length) {
      throw new Error(`送信に失敗: ${result.status} ${result.bytesWritten}/${bytes.length}`);
    }
  }

  async #request(build) {
    const id = this.#nextCorrelationId++;
    await this.#write(build(id));
    return this.#receive((packet) => packet.type === 'rply' && packet.correlationId === id, 'rply');
  }

  async #requestClock(build, name) {
    const { clockRef } = await this.#request(build);
    if (clockRef === null) throw new Error(`${name}の返事にclockRefがない`);
    return clockRef;
  }

  #receive(matches, name) {
    const index = this.#inbox.findIndex(matches);
    if (index >= 0) return this.#inbox.splice(index, 1)[0];
    let waiter;
    const arrived = new Promise((resolve) => {
      waiter = { matches, resolve };
      this.#waiters.add(waiter);
    });
    return this.#limit(arrived, REPLY_TIMEOUT_MS, `${name}が届かない`)
      .finally(() => this.#waiters.delete(waiter));
  }

  async #readForever() {
    try {
      while (!this.#isStopped) {
        const { status, data } = await this.#device.transferIn(this.#endpoints.input, READ_SIZE);
        if (status !== 'ok') throw new Error(`受信に失敗: ${status}`);
        const chunk = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        for (const bytes of this.#splitter.push(chunk)) this.#deliver(protocol.parsePacket(bytes));
      }
    } catch (error) {
      this.#stop(error);
    }
  }

  #deliver(packet) {
    // 映像を送り始めた後に届くのは、毎秒約70回のneedなど、使わないものだけ。
    if (!this.#handshaking || packet.kind === 'need') return;
    for (const waiter of this.#waiters) {
      if (!waiter.matches(packet)) continue;
      this.#waiters.delete(waiter);
      waiter.resolve(packet);
      return;
    }
    this.#inbox.push(packet);
  }

  #limit(promise, ms, message) {
    const either = Promise.race([promise, this.#stopped]);
    return ms === undefined ? either : this.#withTimeout(either, ms, message);
  }

  async #withTimeout(promise, ms, message) {
    let id;
    const timeout = new Promise((_, reject) => {
      id = this.#timers.setTimeout(() => reject(new Error(message)), ms);
    });
    try {
      return await Promise.race([promise, timeout]);
    } finally {
      this.#timers.clearTimeout(id);
    }
  }
}

/**
 * モニターへの接続を保ち、切れたらつなぎ直す。
 *
 * status: disconnected / not-found / busy / connecting / connected / reconnecting / disconnecting
 */
export class Monitor {
  #findDevice;
  #getFormat;
  #timers;
  #onStatus;
  #onSent;
  #correlationId;
  #status = 'disconnected';
  #detail = '';
  #wanted = false;
  #failedBefore = false;
  #retryAt = -Infinity;
  #wake = () => {};
  #loop = null;
  #session = null;
  #disconnecting = null;

  /**
   * findDevice: 許可済みの機器かnullを返す。
   * getFormat: 映像の形式 {width, height, avcC} を返す。接続の手順の途中で必要になる。
   */
  constructor({
    findDevice, getFormat, timers = systemTimers, onStatus = () => {}, onSent = () => {},
    // 前の接続への返事と取り違えないように、毎回違う値から始める。
    firstCorrelationId = BigInt(Math.floor(Math.random() * 2 ** 32)) << 16n,
  }) {
    this.#findDevice = findDevice;
    this.#getFormat = getFormat;
    this.#timers = timers;
    this.#onStatus = onStatus;
    this.#onSent = onSent;
    this.#correlationId = firstCorrelationId;
  }

  get status() { return this.#status; }

  connect() {
    if (this.#disconnecting) {
      this.#disconnecting.then(() => this.connect());
      return;
    }
    if (this.#loop) {
      // 機器を選んだ直後なら、次の探し直しを待たない。失敗の後の2秒は守る。
      if (this.#status === 'not-found') {
        this.#retryAt = -Infinity;
        this.#wake();
      }
      return;
    }
    this.#wanted = true;
    this.#failedBefore = false;
    this.#loop = this.#run().finally(() => { this.#loop = null; });
  }

  send(frame) {
    if (this.#status === 'connected') this.#session.send(frame);
  }

  /** finalFrameを送り終えてから機器を閉じる。つながっていなければ、探すのをやめるだけ。 */
  disconnect(finalFrame) {
    this.#disconnecting ??= this.#disconnect(finalFrame).finally(() => { this.#disconnecting = null; });
    return this.#disconnecting;
  }

  async #disconnect(finalFrame) {
    this.#wanted = false;
    const session = this.#session;
    if (this.#status === 'connected' && finalFrame) {
      this.#setStatus('disconnecting');
      await session.finish(finalFrame);
    }
    session?.end();
    this.#wake();
    await this.#loop;
    this.#setStatus('disconnected');
  }

  async #run() {
    while (this.#wanted) {
      await this.#waitForRetry();
      if (!this.#wanted) return;
      const device = await this.#find();
      if (!this.#wanted) return;
      if (device) await this.#use(device);
      else {
        this.#retryAt = this.#timers.now() + RETRY_MS;
        this.#setStatus(this.#failedBefore ? 'reconnecting' : 'not-found');
      }
    }
  }

  async #find() {
    try {
      return await this.#findDevice();
    } catch {
      return null;
    }
  }

  async #use(device) {
    const attempt = () => this.#setStatus(this.#failedBefore ? 'reconnecting' : 'connecting');
    const session = new Session({
      device,
      timers: this.#timers,
      correlationId: this.#correlationId,
      onSent: this.#onSent,
    });
    this.#correlationId += 16n; // 1回の接続で使うのは4つ
    this.#session = session;
    let failed = false;
    try {
      // 使用中の表示を、2秒ごとの試し直しのたびに点滅させない。
      if (this.#status !== 'busy') attempt();
      const format = await this.#getFormat();
      await session.open();
      attempt();
      await session.handshake(format);
      if (this.#wanted) this.#setStatus('connected');
      await session.stopped;
    } catch (error) {
      if (this.#wanted) {
        failed = true;
        if (error instanceof BusyError) {
          this.#setStatus('busy', error.message);
        } else {
          this.#failedBefore = true;
          this.#setStatus('reconnecting', error?.message ?? String(error));
        }
      }
    } finally {
      await session.close();
      this.#session = null;
      this.#retryAt = failed ? this.#timers.now() + RETRY_MS : -Infinity;
    }
  }

  async #waitForRetry() {
    for (;;) {
      const rest = this.#retryAt - this.#timers.now();
      if (!this.#wanted || !(rest > 0)) return;
      await new Promise((resolve) => {
        const id = this.#timers.setTimeout(resolve, rest);
        this.#wake = () => {
          this.#timers.clearTimeout(id);
          resolve();
        };
      });
    }
  }

  #setStatus(status, detail = '') {
    if (status === this.#status && detail === this.#detail) return;
    this.#status = status;
    this.#detail = detail;
    this.#onStatus(status, detail);
  }
}

/** 送った枚数と、送信の間隔の最大値。間隔は、つなぎ直すたびに測り直す。 */
export class SendStats {
  sent = 0;
  maxGapMs = 0;
  #lastAt = null;

  restart() {
    this.maxGapMs = 0;
    this.#lastAt = null;
  }

  add(now) {
    this.sent++;
    if (this.#lastAt !== null) this.maxGapMs = Math.max(this.maxGapMs, now - this.#lastAt);
    this.#lastAt = now;
  }
}
