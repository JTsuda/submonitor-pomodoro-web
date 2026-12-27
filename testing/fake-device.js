// 偽のモニター。Nodeのテストと、ブラウザでの確認の両方で使う。
// 送られたパケットを読んで返事を作る。src/ のコードは使わない。

const reversed = (bytes, offset) => String.fromCharCode(...bytes.subarray(offset, offset + 4)).split('').reverse().join('');
const domError = (name, message) => Object.assign(new Error(message), { name });

export const VIDEO_REF = 0xaaaa0001n;
export const CLOCK_REF = 0xbbbb0002n;

function build(length, type, write) {
  const bytes = new Uint8Array(length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, length, true);
  [...type].reverse().forEach((c, i) => { bytes[4 + i] = c.charCodeAt(0); });
  write(view, bytes);
  return bytes;
}
const reply = (id, ref) => build(28, 'rply', (view) => {
  view.setBigUint64(8, id, true);
  view.setBigUint64(20, ref, true);
});
const asyn = (kind) => build(20, 'asyn', (view, bytes) => {
  view.setBigUint64(8, 1n, true);
  [...kind].reverse().forEach((c, i) => { bytes[16 + i] = c.charCodeAt(0); });
});
const join = (parts) => Uint8Array.from(parts.flatMap((p) => [...p]));

export class FakeDevice {
  vendorId = 0x05ac;
  productId = 0x12ad;
  // 端点の番号は、決め打ちすると失敗するように、ありふれた値を避けてある。
  configuration = {
    interfaces: [
      { interfaceNumber: 0, alternates: [{ alternateSetting: 0, interfaceClass: 3, interfaceSubclass: 0, interfaceProtocol: 0, endpoints: [] }] },
      {
        interfaceNumber: 2,
        alternates: [{
          alternateSetting: 0, interfaceClass: 0xff, interfaceSubclass: 0x2a, interfaceProtocol: 0xff,
          endpoints: [
            { endpointNumber: 1, type: 'interrupt', direction: 'in' },
            { endpointNumber: 6, type: 'bulk', direction: 'in' },
            { endpointNumber: 5, type: 'bulk', direction: 'out' },
          ],
        }],
      },
    ],
  };

  log = []; // 'open'、パケットの種類、'close' を起きた順に並べる
  packets = [];
  opened = false;
  #incoming = [];
  #reader = null;
  #held = null;

  /**
   * delivery: 'whole' 1転送に1パケット、'split' 1バイトずつ、'merged' 続けて届くものを1転送にまとめる
   * inUse: ほかのプログラムが使用中
   * silent: 返事をしない種類
   */
  constructor({ delivery = 'whole', inUse = false, silent = [] } = {}) {
    Object.assign(this, { delivery, inUse, silent, unplugged: false });
  }

  async open() {
    if (this.unplugged) throw domError('NotFoundError', 'The device was disconnected.');
    if (this.inUse) throw domError('SecurityError', 'Access denied.');
    this.opened = true;
    this.log.push('open');
  }

  async claimInterface(number) {
    if (number !== 2) throw new Error('違うインターフェース');
  }

  async close() {
    this.opened = false;
    this.log.push('close');
    this.#fail(domError('AbortError', 'The transfer was cancelled.'));
    this.#incoming = [];
  }

  async transferOut(endpoint, bytes) {
    if (endpoint !== 5) throw new Error('違う端点');
    if (!this.opened || this.unplugged) throw domError('NetworkError', 'A transfer error has occurred.');
    const type = reversed(bytes, 4);
    const kind = type === 'ping' ? 'ping' : reversed(bytes, 16);
    this.log.push(kind);
    this.packets.push({ kind, bytes: bytes.slice() });
    if (this.#held) await this.#held.promise;
    if (this.unplugged) throw domError('NetworkError', 'A transfer error has occurred.');
    if (type === 'sync' && !this.silent.includes(kind)) this.#answer(kind, bytes);
    return { status: 'ok', bytesWritten: bytes.length };
  }

  transferIn(endpoint) {
    if (endpoint !== 6) return Promise.reject(new Error('違う端点'));
    if (this.unplugged) return Promise.reject(domError('NetworkError', 'A transfer error has occurred.'));
    return new Promise((resolve, reject) => {
      this.#reader = { resolve, reject };
      this.#flush();
    });
  }

  /** 送信を、releaseを呼ぶまで終わらせない。 */
  hold() {
    let release;
    const promise = new Promise((resolve) => { release = resolve; });
    this.#held = { promise };
    return () => {
      this.#held = null;
      release();
    };
  }

  unplug() {
    this.unplugged = true;
    this.#fail(domError('NetworkError', 'A transfer error has occurred.'));
  }

  #answer(kind, bytes) {
    const id = new DataView(bytes.buffer, bytes.byteOffset).getBigUint64(20, true);
    const answer = {
      cwpa: () => [reply(id, 0x77n), asyn('hpd1')],
      cvrp: () => [asyn('need'), reply(id, VIDEO_REF), asyn('need')],
      clok: () => [reply(id, CLOCK_REF)],
      time: () => [reply(id, 0n)],
    }[kind]();
    const stream = join(answer);
    if (this.delivery === 'split') this.#incoming.push(...[...stream].map((b) => Uint8Array.of(b)));
    else if (this.delivery === 'merged') this.#incoming.push(stream);
    else this.#incoming.push(...answer);
    this.#flush();
  }

  #flush() {
    if (!this.#reader || this.#incoming.length === 0) return;
    const { resolve } = this.#reader;
    this.#reader = null;
    const chunk = this.#incoming.shift();
    resolve({ status: 'ok', data: new DataView(chunk.buffer) });
  }

  #fail(error) {
    this.#reader?.reject(error);
    this.#reader = null;
  }
}
