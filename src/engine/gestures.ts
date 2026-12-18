import type { PointerSample, ViewportTransform } from './types';

export interface GestureClassification {
  kind: 'primary' | 'palm-erase';
  eraserRadius: number;
}

const PALM_MIN_AXIS_FLOOR_PX = 64;
const PALM_VIEWPORT_RATIO = 0.052;
const PALM_AREA_FACTOR = 0.85;
const MIN_SCALE = 0.35;
const MAX_SCALE = 4.0;

export function classifyPointerGesture(
  sample: PointerSample,
  viewportWidth = 1280,
  palmEraseEnabled = true,
): GestureClassification {
  if (palmEraseEnabled && sample.pointerType === 'touch') {
    const vpW = Math.max(640, viewportWidth || 1280);
    const minAxis = Math.max(PALM_MIN_AXIS_FLOOR_PX, Math.round(vpW * PALM_VIEWPORT_RATIO));
    const minArea = Math.round(minAxis * minAxis * PALM_AREA_FACTOR);
    const w = Math.max(0, sample.width || 0);
    const h = Math.max(0, sample.height || 0);
    if (w >= minAxis || h >= minAxis || w * h >= minArea) {
      const span = Math.max(w, h);
      const radius = Math.max(42, Math.min(96, Math.round(span * 0.85)));
      return { kind: 'palm-erase', eraserRadius: radius };
    }
  }
  return { kind: 'primary', eraserRadius: 0 };
}

export function screenToWorld(
  clientX: number,
  clientY: number,
  vp: ViewportTransform,
): { x: number; y: number } {
  return {
    x: (clientX - vp.panX) / vp.scale,
    y: (clientY - vp.panY) / vp.scale,
  };
}

export function worldToScreen(
  worldX: number,
  worldY: number,
  vp: ViewportTransform,
): { x: number; y: number } {
  return {
    x: worldX * vp.scale + vp.panX,
    y: worldY * vp.scale + vp.panY,
  };
}

export function computeTwoFingerTransform(
  prev: ViewportTransform,
  prevA: { x: number; y: number },
  prevB: { x: number; y: number },
  currA: { x: number; y: number },
  currB: { x: number; y: number },
): ViewportTransform {
  const prevMidX = (prevA.x + prevB.x) * 0.5;
  const prevMidY = (prevA.y + prevB.y) * 0.5;
  const currMidX = (currA.x + currB.x) * 0.5;
  const currMidY = (currA.y + currB.y) * 0.5;

  const prevDist = Math.hypot(prevB.x - prevA.x, prevB.y - prevA.y);
  const currDist = Math.hypot(currB.x - currA.x, currB.y - currA.y);

  const ratio = prevDist > 8 ? currDist / prevDist : 1;
  const nextScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, prev.scale * ratio));

  // Anchor world point that was under prevMid so it lands under currMid
  const worldAnchorX = (prevMidX - prev.panX) / prev.scale;
  const worldAnchorY = (prevMidY - prev.panY) / prev.scale;

  return {
    scale: nextScale,
    panX: currMidX - worldAnchorX * nextScale,
    panY: currMidY - worldAnchorY * nextScale,
  };
}
