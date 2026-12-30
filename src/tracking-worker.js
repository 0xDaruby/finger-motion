import { createDetector } from './detector.js';

let detector;
self.onmessage = async ({ data: { base, frame, time } }) => {
  try {
    if (base) {
      detector = await createDetector(base, 'CPU');
      self.postMessage({ ready: true });
    } else {
      self.postMessage({ result: detector.recognizeForVideo(frame, time), time });
    }
  } catch (error) {
    self.postMessage({ error: String(error) });
  } finally {
    frame?.close();
  }
};
