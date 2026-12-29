/**
 * hand-features.ts — turns the 21 hand landmarks MediaPipe Hands finds into
 * the numbers the Hand trainer's KNN classifier compares.
 *
 * Kept free of imports so it can be unit-tested in plain Node.
 *
 * Why landmarks and not pixels: the Image trainer compares whole camera
 * frames, so the room, the light and where the hand sits outweigh how many
 * fingers are up. Here only the hand's shape counts:
 *   - positions are measured from the hand's own centre, so moving the hand
 *     around the frame changes nothing;
 *   - they are divided by the palm size, so near and far look the same;
 *   - five "is this finger out?" values are added, because finger counts and
 *     most classroom gestures are decided by exactly that.
 */

export interface Point2D {
  x: number;
  y: number;
}

export const HAND_LANDMARK_COUNT = 21;

const WRIST = 0;
const THUMB_TIP = 4;
const INDEX_MCP = 5;
const MIDDLE_MCP = 9;
const RING_MCP = 13;
const PINKY_MCP = 17;
/** [pip, tip] for the four long fingers. */
const FINGERS: Array<[number, number]> = [
  [6, 8],
  [10, 12],
  [14, 16],
  [18, 20],
];

/** Shape values count a bit more than raw positions in the comparison. */
const EXTENSION_WEIGHT = 1.5;

/** 42 position values + 5 finger-extension values. */
export const HAND_FEATURE_LENGTH = HAND_LANDMARK_COUNT * 2 + 5;

function dist(a: Point2D, b: Point2D): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Feature vector for one hand, or null when the landmarks are unusable
 * (fewer than 21, or a collapsed palm). Units do not matter: pixels and
 * 0–1 coordinates give the same result.
 */
export function handFeatures(points: readonly Point2D[]): number[] | null {
  if (points.length < HAND_LANDMARK_COUNT) return null;
  const kp = points.slice(0, HAND_LANDMARK_COUNT);
  for (const p of kp) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
  }
  const wrist = kp[WRIST]!;
  const palm =
    (dist(wrist, kp[INDEX_MCP]!) +
      dist(wrist, kp[MIDDLE_MCP]!) +
      dist(wrist, kp[RING_MCP]!) +
      dist(wrist, kp[PINKY_MCP]!)) /
    4;
  if (!(palm > 1e-6)) return null;

  let cx = 0;
  let cy = 0;
  for (const p of kp) {
    cx += p.x;
    cy += p.y;
  }
  cx /= kp.length;
  cy /= kp.length;

  const out: number[] = [];
  for (const p of kp) {
    out.push((p.x - cx) / palm, (p.y - cy) / palm);
  }

  // Long fingers: a straight finger's tip is much further from the wrist than
  // its middle joint; a curled one folds back past it. 0 ≈ halfway.
  for (const [pip, tip] of FINGERS) {
    const ratio = dist(wrist, kp[tip]!) / Math.max(dist(wrist, kp[pip]!), 1e-6);
    out.push((ratio - 1) * EXTENSION_WEIGHT);
  }
  // Thumb: out when its tip is far from the index knuckle.
  out.push((dist(kp[THUMB_TIP]!, kp[INDEX_MCP]!) / palm - 0.6) * EXTENSION_WEIGHT);

  return out;
}
