// One local socket for all workers. A reply releases its slot even when a
// newer result has already reached the display.
import { motionTracker } from './motion.js';

export function startNative(video, accept, fallback) {
  const motion = motionTracker(video, accept);
  const socket = new WebSocket('ws://127.0.0.1:4174/track');
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const pending = new Map();
  let limit = 0;
  let encoding = false;
  let last = -1;
  let stopped = false;
  let watchdog = setTimeout(disconnect, 15000);

  function disconnect() {
    if (stopped) return;
    stopped = true;
    clearTimeout(watchdog);
    socket.close();
    fallback();
  }

  function capture(time) {
    if (stopped) return;
    video.requestVideoFrameCallback(capture);
    if (document.hidden || !video.videoWidth) return;
    const reference = motion.frame(time);
    if (encoding || pending.size >= limit) return;
    const stamp = Math.floor(time);
    const ratio = Math.min(1, 480 / Math.max(video.videoWidth, video.videoHeight));
    const w = Math.round(video.videoWidth * ratio);
    const h = Math.round(video.videoHeight * ratio);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    ctx.drawImage(video, 0, 0, w, h);
    const frame = new ArrayBuffer(8);
    const header = new DataView(frame);
    header.setUint32(0, stamp, true);
    header.setUint16(4, w, true);
    header.setUint16(6, h, true);
    encoding = true;
    canvas.toBlob((jpeg) => {
      encoding = false;
      if (stopped) return;
      if (!jpeg) return disconnect();
      if (!pending.size) watchdog = setTimeout(disconnect, 3000);
      pending.set(stamp, reference);
      socket.send(new Blob([frame, jpeg]));
    }, 'image/jpeg', 0.86);
  }

  socket.onclose = disconnect;
  socket.onerror = disconnect;
  socket.onmessage = ({ data }) => {
    if (stopped) return;
    clearTimeout(watchdog);
    const result = JSON.parse(data);
    if (result.ready) {
      limit = result.ready;
      video.requestVideoFrameCallback(capture);
      return;
    }
    const image = pending.get(result.time);
    pending.delete(result.time);
    if (pending.size) watchdog = setTimeout(disconnect, 3000);
    if (!image || result.skipped || result.time <= last || performance.now() - result.time > 350) return;
    last = result.time;
    motion.result(result, last, image);
  };
}
