import { buildAvcC, keepSlices, parseAvcC, rgbaToI420 } from './h264.js';

// Highが使えないPCでは、MainとBaselineを順に試す。
const CODECS = ['avc1.640028', 'avc1.4d0028', 'avc1.42e028'];

export class UnsupportedError extends Error {}

/** 1枚ずつ、キーフレームだけのH.264にする。同時に2つのencodeを呼ばないこと。 */
export class H264Encoder {
  #width;
  #height;
  #config = null;
  #encoder = null;
  #chunk = null;
  #avcC = null;
  #error = null;

  constructor(width, height) {
    this.#width = width;
    this.#height = height;
  }

  async #findConfig() {
    if (!('VideoEncoder' in globalThis)) throw new UnsupportedError('VideoEncoderがない');
    for (const codec of CODECS) {
      const config = {
        codec,
        width: this.#width,
        height: this.#height,
        framerate: 1,
        bitrate: 400_000,
        latencyMode: 'realtime',
        avc: { format: 'avc' },
      };
      if ((await VideoEncoder.isConfigSupported(config)).supported) return config;
    }
    throw new UnsupportedError('H.264の変換に対応していない');
  }

  async #open() {
    this.#config ??= await this.#findConfig();
    this.#avcC = null;
    this.#error = null;
    this.#encoder = new VideoEncoder({
      output: (chunk, metadata) => {
        this.#chunk = new Uint8Array(chunk.byteLength);
        chunk.copyTo(this.#chunk);
        const description = metadata?.decoderConfig?.description;
        if (description) this.#avcC = buildAvcC(parseAvcC(viewOf(description)));
      },
      error: (error) => { this.#error = error; },
    });
    this.#encoder.configure(this.#config);
  }

  /** rgbaは画面1枚分、timeMsは単調時計のミリ秒。 */
  async encode(rgba, timeMs) {
    if (this.#encoder?.state !== 'configured') await this.#open();
    const frame = new VideoFrame(rgbaToI420(rgba, this.#width, this.#height), {
      format: 'I420',
      codedWidth: this.#width,
      codedHeight: this.#height,
      timestamp: Math.round(timeMs * 1000),
      colorSpace: { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false },
    });
    this.#chunk = null;
    try {
      this.#encoder.encode(frame, { keyFrame: true });
      await this.#encoder.flush();
      if (!this.#chunk || !this.#avcC) throw this.#error ?? new Error('変換した画像が出てこなかった');
      return {
        width: this.#width,
        height: this.#height,
        timeMs,
        nalu: keepSlices(this.#chunk),
        avcC: this.#avcC,
      };
    } catch (error) {
      // 次の1枚で作り直す。
      if (this.#encoder.state !== 'closed') this.#encoder.close();
      throw error;
    } finally {
      frame.close();
    }
  }
}

const viewOf = (source) => (ArrayBuffer.isView(source)
  ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
  : new Uint8Array(source));
