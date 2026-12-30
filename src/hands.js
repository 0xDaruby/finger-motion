import { watchFrames } from './watch-frames.js';
import { OneEuro, clamp } from './filters.js';

const GESTURES = new Map([
  ['Closed_Fist', 'Closed fist'],
  ['Open_Palm', 'Open palm'],
  ['Pointing_Up', 'Pointing up'],
  ['Thumb_Down', 'Thumbs down'],
  ['Thumb_Up', 'Thumbs up'],
  ['Victory', 'Peace sign'],
  ['ILoveYou', 'I love you'],
]);

const PALM = [0, 5, 9, 13, 17];
const TIPS = [4, 8, 12, 16, 20];
const FINGERS = [
  [5, 6, 8],
  [9, 10, 12],
  [13, 14, 16],
  [17, 18, 20],
];

const LEAD_GRACE_MS = 500; // lead survives short detection dropouts
const TOOL_GRACE_MS = 300;
// Openness (mean fingertip distance from palm centre / palm length) of a fist and of a spread hand.
// The ranges are deliberately narrower than the full motion, so a partial squeeze already covers the whole scale.
const OPEN_MIN = 0.65;
const OPEN_MAX = 0.95;
// Thumb tip to index tip distance / palm length: pinched vs spread.
const PINCH_MIN = 0.25;
const PINCH_MAX = 0.9;

const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const dist2 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// Uses metric world landmarks, so the result does not depend on distance to the camera.
function countFingers(w) {
  let n = 0;
  for (const [mcp, pip, tip] of FINGERS) {
    if (dist3(w[tip], w[0]) > dist3(w[pip], w[0]) * 1.12 && dist3(w[tip], w[mcp]) > dist3(w[pip], w[mcp]) * 1.25) n++;
  }
  // Thumb: stuck out when its tip is far from the pinky knuckle relative to palm width.
  if (dist3(w[4], w[17]) > dist3(w[5], w[17]) * 1.4) n++;
  return n;
}

function openness(w) {
  const c = { x: 0, y: 0, z: 0 };
  for (const i of PALM) {
    c.x += w[i].x / PALM.length;
    c.y += w[i].y / PALM.length;
    c.z += w[i].z / PALM.length;
  }
  let sum = 0;
  for (const i of TIPS) sum += dist3(w[i], c);
  const palm = dist3(w[0], w[9]);
  const open = clamp((sum / TIPS.length / palm - OPEN_MIN) / (OPEN_MAX - OPEN_MIN), 0, 1);
  const pinch = clamp((dist3(w[4], w[8]) / palm - PINCH_MIN) / (PINCH_MAX - PINCH_MIN), 0, 1);
  // Either closing the whole hand or pinching thumb and index shrinks the figure.
  return Math.min(open, pinch);
}

class Track {
  constructor(d, now) {
    this.t = now;
    this.fx = new OneEuro(1.6, 0.024, 2);
    this.fy = new OneEuro(1.6, 0.024, 2);
    this.fs = new OneEuro(0.8, 0.003);
    this.fo = new OneEuro(2.5, 2.0);
    this.ftx = new OneEuro(2.5, 0.02);
    this.fty = new OneEuro(2.5, 0.02);
    this.pending = null;
    this.fingers = d.fingers;
    this.vx = this.vy = this.twist = this.openRate = 0;
    this.tipX = this.tipY = this.angle = null;
    this.update(d, now);
  }

  update(d, now) {
    const dt = Math.max(1 / 120, (now - this.t) / 1000);
    this.t = now;
    this.seen = performance.now(); // Grace periods start when the result arrives.
    this.gesture = d.gesture;
    this.rawX = d.x;
    this.rawY = d.y;
    // Smooth small landmark noise while following fast movement closely.
    const previous = this.pts;
    this.pts = d.pts.map((p, i) => {
      if (!previous) return p;
      const old = previous[i];
      const speed = dist2(p, old) / (dt * Math.max(d.size, 20));
      const weight = 1 - Math.exp(-(13 + 25 * speed) * dt);
      return { x: old.x + weight * (p.x - old.x), y: old.y + weight * (p.y - old.y) };
    });
    this.x = this.fx.filter(d.x, dt);
    this.y = this.fy.filter(d.y, dt);
    this.size = this.fs.filter(d.size, dt);

    // Confirm a pose over time so slower cameras do not need three frames.
    if (d.fresh && this.pending !== d.fingers) {
      this.pending = d.fingers;
      this.pendingSince = now;
    } else if (d.fresh && now - this.pendingSince >= 50) {
      this.fingers = d.fingers;
    }

    const open = this.fo.filter(d.open, dt);
    if (this.open !== undefined) this.openRate += 0.5 * ((open - this.open) / dt - this.openRate);
    this.open = open;

    const tx = this.ftx.filter(d.pts[8].x, dt);
    const ty = this.fty.filter(d.pts[8].y, dt);
    if (this.tipX !== null) {
      this.vx += 0.6 * ((tx - this.tipX) / dt - this.vx);
      this.vy += 0.6 * ((ty - this.tipY) / dt - this.vy);
      this.twist += 0.5 * (wrapAngle(d.angle - this.angle) / dt - this.twist);
    }
    this.tipX = tx;
    this.tipY = ty;
    this.angle = d.angle;
  }
}

/**
 * Starts hand tracking on the video. Returns read(now) -> { lead, tool, hands }.
 * The first hand to enter the frame becomes the lead; the second one is the tool.
 */
export async function startTracking(video, view, onError) {
  let lead = null;
  let tool = null;

  // Normalised landmark -> mirrored screen pixels, accounting for object-fit: cover.
  function toPx(lm) {
    const s = Math.max(view.W / video.videoWidth, view.H / video.videoHeight);
    const dw = video.videoWidth * s;
    const dh = video.videoHeight * s;
    return { x: (view.W - dw) / 2 + (1 - lm.x) * dw, y: (view.H - dh) / 2 + lm.y * dh };
  }

  function measure(lm, world, fresh, category) {
    const gesture = category?.score >= 0.6 ? GESTURES.get(category.categoryName) : undefined;
    const pts = lm.map(toPx);
    let x = 0;
    let y = 0;
    for (const i of PALM) {
      x += pts[i].x / PALM.length;
      y += pts[i].y / PALM.length;
    }
    return {
      pts,
      x,
      y,
      size: Math.max(dist2(pts[0], pts[9]), dist2(pts[5], pts[17]) * 1.3),
      fresh,
      gesture,
      fingers: countFingers(world),
      open: openness(world),
      angle: Math.atan2(pts[9].y - pts[0].y, pts[9].x - pts[0].x),
    };
  }

  const gap = (tr, d) => Math.hypot(d.x - tr.rawX, d.y - tr.rawY);
  const near = (tr, d) => gap(tr, d) < Math.max(view.W * 0.25, tr.size * 3);

  let completed = 0;
  let detections = 0;
  let modelFps;
  let sampleStart = performance.now();
  let trackingFps = 0;
  function process(result, now) {
    if (result.fresh) detections++;
    if (result.landmarks.length) completed++;
    const dets = result.landmarks.map((lm, i) => measure(lm, result.worldLandmarks[i], result.fresh, result.gestures[i]?.[0]));

    // Keep identities by position: MediaPipe does not give stable hand ids.
    if (lead && tool && dets.length === 1) {
      const [d] = dets;
      const closest = gap(tool, d) < gap(lead, d) ? tool : lead;
      if (near(closest, d)) closest.update(d, now);
      dets.length = 0;
    } else if (lead && tool && dets.length === 2) {
      const [a, b] = dets;
      const straight = gap(lead, a) + gap(tool, b) <= gap(lead, b) + gap(tool, a);
      lead.update(straight ? a : b, now);
      tool.update(straight ? b : a, now);
      dets.length = 0;
    } else {
      for (const tr of [lead, tool]) {
        if (!tr || !dets.length) continue;
        let best = 0;
        for (let i = 1; i < dets.length; i++) if (gap(tr, dets[i]) < gap(tr, dets[best])) best = i;
        if (near(tr, dets[best])) tr.update(dets.splice(best, 1)[0], now);
      }
    }
    for (const d of dets) {
      if (!lead) lead = new Track(d, now);
      else if (!tool) tool = new Track(d, now);
    }
  }

  function expire(now) {
    if (tool && now - tool.seen > TOOL_GRACE_MS) tool = null;
    if (lead && now - lead.seen > LEAD_GRACE_MS) {
      lead = tool; // the remaining hand takes over the figure
      tool = null;
    }
  }

  const mode = await watchFrames(video, process, onError);

  return {
    read(now) {
      if (now - sampleStart >= 1000) {
        trackingFps = Math.round(completed * 1000 / (now - sampleStart));
        modelFps = Math.round(detections * 1000 / (now - sampleStart));
        detections = 0;
        completed = 0;
        sampleStart = now;
      }
      expire(now);
      return {
        trackingFps, modelFps, backend: mode.name,
        lead: lead && { x: lead.x, y: lead.y, size: lead.size, fingers: lead.fingers, gesture: lead.gesture },
        tool: tool && {
          gesture: tool.gesture,
          open: tool.open,
          openRate: tool.openRate,
          vx: tool.vx,
          vy: tool.vy,
          twist: tool.twist,
          fresh: now - tool.seen < 120,
        },
        hands: [lead, tool].map((tr) => tr && now - tr.seen < 150 ? tr.pts : null),
      };
    },
  };
}
