// Match small patches around landmarks between real camera frames.
// A new MediaPipe result replaces the tracked positions and supplies the 3D pose.
const W = 192;

function match(a, b, p, height, range) {
  const x = Math.round(p.x * W);
  const y = Math.round(p.y * height);
  if (x < 3 || x >= W - 3 || y < 3 || y >= height - 3) return null;
  let best = Infinity;
  let dx = 0;
  let dy = 0;
  function search(cx, cy, radius, step) {
    for (let j = cy - radius; j <= cy + radius; j += step) {
      if (y + j < 3 || y + j >= height - 3) continue;
      for (let i = cx - radius; i <= cx + radius; i += step) {
        if (x + i < 3 || x + i >= W - 3) continue;
        let cost = (i * i + j * j) * 0.8;
        const shift = j * W + i;
        for (let row = -3; row <= 3 && cost < best; row++) {
          const k = (y + row) * W + x;
          for (let t = k - 3; t <= k + 3; t++) cost += Math.abs(a[t] - b[t + shift]);
        }
        if (cost < best) {
          best = cost;
          dx = i;
          dy = j;
        }
      }
    }
  }
  search(0, 0, range, 2);
  search(dx, dy, 1, 1);
  return best < 49 * 28 ? [dx, dy] : null;
}

export function motionTracker(video, accept) {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let latest;
  let previous;
  let pose;
  let anchor = -Infinity;
  return {
    result(result, time, image) {
      latest = { result, time, image };
    },
    frame(time) {
      const h = Math.max(1, Math.round(W * video.videoHeight / video.videoWidth));
      if (canvas.height !== h) canvas.height = h;
      ctx.drawImage(video, 0, 0, W, h);
      const rgba = ctx.getImageData(0, 0, W, h).data;
      const gray = new Uint8Array(W * h);
      for (let k = 0; k < gray.length; k++) gray[k] = (rgba[4*k] + 2*rgba[4*k+1] + rgba[4*k+2]) >> 2;
      const fresh = !!latest;
      if (fresh) {
        pose = latest.result;
        previous = latest.image;
        anchor = latest.time;
        latest = null;
      }
      const landmarks = [];
      const worldLandmarks = [];
      const gestures = [];
      // Allow one slow model refresh while the image matches remain reliable.
      if (time - anchor < 650 && previous?.length === gray.length) {
        pose.landmarks.forEach((hand, index) => {
          const offsets = hand.map(p => match(previous, gray, p, h, fresh ? 12 : 6));
          const good = offsets.filter(Boolean);
          if (good.length < 11) return;
          const median = [0, 1].map(axis => good.map(v => v[axis]).sort((a,b) => a-b)[good.length >> 1]);
          const moved = hand.map((p, i) => {
            const v = offsets[i] ?? median;
            const delta = Math.hypot(v[0] - median[0], v[1] - median[1]) > 5 ? median : v;
            return { x: p.x + delta[0] / W, y: p.y + delta[1] / h, z: p.z };
          });
          landmarks.push(moved);
          worldLandmarks.push(pose.worldLandmarks[index]);
          gestures.push(pose.gestures[index]);
        });
      }
      pose = { landmarks, worldLandmarks, gestures };
      previous = gray;
      accept({ ...pose, fresh }, time);
      return gray;
    },
  };
}
