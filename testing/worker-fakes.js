// tools/check-page.js が src/worker.js より先に読み込ませる。Workerの時計、USB、ファイルの許可だけを偽物にする。
import { FakeDevice } from '/testing/fake-device.js';

const realNow = Date.now;
let offset = 0;
Date.now = () => realNow() + offset;

let device = null;
Object.defineProperty(navigator, 'usb', { value: { getDevices: async () => (device ? [device] : []) } });

// 開き直した直後から許可を切らせるため、最初の値はWorkerの前に決めておく。
let filePermission = globalThis.firstFilePermission ?? 'granted';
FileSystemHandle.prototype.queryPermission = async () => filePermission;

const channel = new BroadcastChannel('fakes');
channel.onmessage = ({ data }) => {
  if (data.do === 'skip') offset += data.ms;
  if (data.do === 'permit') filePermission = data.permission;
  if (data.do === 'plug') device = new FakeDevice({ delivery: 'split', inUse: data.inUse });
  if (data.do === 'release') device.inUse = false;
  if (data.do === 'unplug') {
    const old = device;
    device = null;
    old.unplug();
  }
  if (data.do === 'read') channel.postMessage({ log: device.log, packets: device.packets });
};
