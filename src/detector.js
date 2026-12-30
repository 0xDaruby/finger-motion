import { FilesetResolver, GestureRecognizer } from '@mediapipe/tasks-vision';

export async function createDetector(base, delegate) {
  const fileset = await FilesetResolver.forVisionTasks(base + 'wasm');
  return GestureRecognizer.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: base + 'models/gesture_recognizer.task', delegate },
    runningMode: 'VIDEO',
    numHands: 2,
    minHandDetectionConfidence: 0.55,
    minHandPresenceConfidence: 0.55,
    minTrackingConfidence: 0.5,
  });
}
