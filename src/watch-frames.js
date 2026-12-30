import { startNative } from './native.js';
import { motionTracker } from './motion.js';
import TrackingWorker from './tracking-worker.js?worker';

export async function watchFrames(video, accept, onError) {
  const mode = { name: 'Browser' };
  if (document.documentElement.hasAttribute('data-native') &&
      location.origin === 'http://127.0.0.1:4174' && !new URLSearchParams(location.search).has('browser')) {
    mode.name = 'Native';
    startNative(video, accept, () => {
      mode.name = 'Browser';
      watchBrowser(video, accept, onError).catch(onError);
    });
  } else {
    await watchBrowser(video, accept, onError);
  }
  return mode;
}

async function watchBrowser(video, accept, onError) {
  const motion = motionTracker(video, accept);
  const base = new URL(import.meta.env.BASE_URL, location.href).href;
  let worker;
  let detector;
  let reference;
  let failed = false;
  let lastMediaTime = -Infinity;

  async function fallback(error) {
    console.warn('Switching to single-thread tracking', error);
    worker?.terminate();
    worker = null;
    const { createDetector } = await import('./detector.js');
    detector = await createDetector(base, 'GPU').catch(() => createDetector(base, 'CPU'));
    reference = null;
  }

  function stop(error) {
    failed = true;
    worker?.terminate();
    onError(error);
  }

  try {
    worker = new TrackingWorker();
    await new Promise((resolve, reject) => {
      worker.onerror = reject;
      worker.onmessage = ({ data }) => data.ready ? resolve() : reject(data.error);
      worker.postMessage({ base });
    });
    worker.onerror = (error) => fallback(error).catch(stop);
    worker.onmessage = ({ data }) => {
      if (data.error) return fallback(data.error).catch(stop);
      motion.result(data.result, data.time, reference);
      reference = null;
    };
  } catch (error) {
    await fallback(error);
  }

  async function onFrame(time, { mediaTime }) {
    if (failed) return;
    video.requestVideoFrameCallback(onFrame);
    if (document.hidden || !video.videoWidth || mediaTime === lastMediaTime) return;
    lastMediaTime = mediaTime;
    // Follow the current image even while an earlier pose is being inferred.
    const image = motion.frame(time);
    if (detector) {
      try {
        motion.result(detector.recognizeForVideo(video, time), time, image);
      } catch (error) {
        stop(error);
      }
      return;
    }
    if (reference || !worker) return;
    reference = image;
    try {
      const width = Math.min(480, video.videoWidth);
      const height = Math.round(width * video.videoHeight / video.videoWidth);
      const frame = await createImageBitmap(video, { resizeWidth: width, resizeHeight: height, resizeQuality: 'low' });
      if (!worker) return frame.close();
      worker.postMessage({ frame, time }, [frame]);
    } catch (error) {
      await fallback(error).catch(stop);
    }
  }
  video.requestVideoFrameCallback(onFrame);
}
