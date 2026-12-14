import type { BoardElement, RectBounds, ShapeElement, StrokeElement, StrokePoint } from './types';

export function distanceToSegmentSq(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (dx === 0 && dy === 0) {
    return (px - x1) ** 2 + (py - y1) ** 2;
  }
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)));
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  return (px - projX) ** 2 + (py - projY) ** 2;
}

const strokeBoundsCache = new WeakMap<
  StrokeElement,
  { count: number; size: number; bounds: RectBounds }
>();

export function getElementBounds(el: BoardElement): RectBounds {
  switch (el.type) {
    case 'stroke': {
      if (el.points.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
      const cached = strokeBoundsCache.get(el);
      if (cached && cached.count === el.points.length && cached.size === el.size) {
        return cached.bounds;
      }
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const p of el.points) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
      const pad = el.size * 0.5;
      const bounds: RectBounds = {
        x: minX - pad,
        y: minY - pad,
        width: Math.max(1, maxX - minX + pad * 2),
        height: Math.max(1, maxY - minY + pad * 2),
      };
      strokeBoundsCache.set(el, { count: el.points.length, size: el.size, bounds });
      return bounds;
    }
    case 'shape': {
      const minX = Math.min(el.x1, el.x2);
      const minY = Math.min(el.y1, el.y2);
      const maxX = Math.max(el.x1, el.x2);
      const maxY = Math.max(el.y1, el.y2);
      return {
        x: minX,
        y: minY,
        width: Math.max(1, maxX - minX),
        height: Math.max(1, maxY - minY),
      };
    }
    case 'text': {
      const lines = el.text.split('\n');
      const maxChars = Math.max(1, ...lines.map((l) => l.length));
      return {
        x: el.x,
        y: el.y - el.fontSize,
        width: maxChars * el.fontSize * 0.6,
        height: lines.length * el.fontSize * 1.25,
      };
    }
    case 'image':
      return { x: el.x, y: el.y, width: el.width, height: el.height };
  }
}

function rectsIntersect(a: RectBounds, b: RectBounds): boolean {
  return (
    a.x <= b.x + b.width &&
    a.x + a.width >= b.x &&
    a.y <= b.y + b.height &&
    a.y + a.height >= b.y
  );
}

function isElementLocked(el: BoardElement): boolean {
  return el.type === 'image' && Boolean(el.locked);
}

export function doesCircleHitElement(
  el: BoardElement,
  cx: number,
  cy: number,
  radius: number,
): boolean {
  if (isElementLocked(el)) return false;

  const bounds = getElementBounds(el);
  const circleBox: RectBounds = {
    x: cx - radius,
    y: cy - radius,
    width: radius * 2,
    height: radius * 2,
  };
  if (!rectsIntersect(bounds, circleBox)) return false;

  if (el.type === 'stroke') {
    const thresholdSq = (radius + el.size * 0.5) ** 2;
    if (el.points.length === 1) {
      const p = el.points[0];
      return (cx - p.x) ** 2 + (cy - p.y) ** 2 <= thresholdSq;
    }
    for (let i = 0; i < el.points.length - 1; i++) {
      const a = el.points[i];
      const b = el.points[i + 1];
      if (distanceToSegmentSq(cx, cy, a.x, a.y, b.x, b.y) <= thresholdSq) {
        return true;
      }
    }
    return false;
  }

  if (el.type === 'shape') {
    const thresholdSq = (radius + el.size * 0.5) ** 2;
    if (el.shape === 'line' || el.shape === 'arrow') {
      return distanceToSegmentSq(cx, cy, el.x1, el.y1, el.x2, el.y2) <= thresholdSq;
    }
    // Check perimeter edges of rect / triangle / ellipse bounding box
    const { x, y, width, height } = bounds;
    return (
      distanceToSegmentSq(cx, cy, x, y, x + width, y) <= thresholdSq ||
      distanceToSegmentSq(cx, cy, x + width, y, x + width, y + height) <= thresholdSq ||
      distanceToSegmentSq(cx, cy, x + width, y + height, x, y + height) <= thresholdSq ||
      distanceToSegmentSq(cx, cy, x, y + height, x, y) <= thresholdSq
    );
  }

  return true;
}

export function eraseElementsAtPoint(
  elements: BoardElement[],
  cx: number,
  cy: number,
  radius: number,
  zoneIndex?: number,
): BoardElement[] {
  let changed = false;
  const next = elements.filter((el) => {
    if (zoneIndex !== undefined && (el.type === 'stroke' || el.type === 'shape')) {
      if (el.zoneIndex !== undefined && el.zoneIndex !== zoneIndex) {
        return true;
      }
    }
    const hit = doesCircleHitElement(el, cx, cy, radius);
    if (hit) changed = true;
    return !hit;
  });
  return changed ? next : elements;
}

let partialSplitSeq = 0;

function lerpStrokePoint(a: StrokePoint, b: StrokePoint, t: number): StrokePoint {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    pressure: a.pressure + (b.pressure - a.pressure) * t,
  };
}

function pushDistinctPoint(pts: StrokePoint[], pt: StrokePoint): void {
  if (pts.length === 0) {
    pts.push(pt);
    return;
  }
  const last = pts[pts.length - 1];
  if (Math.hypot(pt.x - last.x, pt.y - last.y) > 0.05) {
    pts.push(pt);
  }
}

function polylineLength(pts: StrokePoint[]): number {
  let len = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    len += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
  }
  return len;
}

function clipPolylineOutsideCircle(
  points: StrokePoint[],
  cx: number,
  cy: number,
  r: number,
): StrokePoint[][] {
  if (points.length === 0) return [];
  const rSq = r * r;
  if (points.length === 1) {
    const p = points[0];
    return (p.x - cx) ** 2 + (p.y - cy) ** 2 > rSq ? [[p]] : [];
  }

  const chunks: StrokePoint[][] = [];
  let current: StrokePoint[] = [];

  const flush = () => {
    if (current.length >= 2 && polylineLength(current) >= 1.5) {
      chunks.push(current);
    }
    current = [];
  };

  for (let i = 0; i < points.length - 1; i++) {
    const A = points[i];
    const B = points[i + 1];
    const dx = B.x - A.x;
    const dy = B.y - A.y;
    const fx = A.x - cx;
    const fy = A.y - cy;
    const a = dx * dx + dy * dy;

    if (a < 1e-6) {
      if (fx * fx + fy * fy > rSq) {
        pushDistinctPoint(current, A);
      } else {
        flush();
      }
      continue;
    }

    const b = 2 * (fx * dx + fy * dy);
    const c = fx * fx + fy * fy - rSq;
    const disc = b * b - 4 * a * c;

    if (disc <= 0) {
      pushDistinctPoint(current, A);
      pushDistinctPoint(current, B);
      continue;
    }

    const sqrtDisc = Math.sqrt(disc);
    const t1 = (-b - sqrtDisc) / (2 * a);
    const t2 = (-b + sqrtDisc) / (2 * a);

    if (t2 <= 0 || t1 >= 1) {
      pushDistinctPoint(current, A);
      pushDistinctPoint(current, B);
      continue;
    }

    if (t1 > 0) {
      pushDistinctPoint(current, A);
      pushDistinctPoint(current, lerpStrokePoint(A, B, t1));
    }
    flush();

    if (t2 < 1) {
      pushDistinctPoint(current, lerpStrokePoint(A, B, t2));
      pushDistinctPoint(current, B);
    }
  }

  flush();
  return chunks;
}

function shapeToPolylines(el: ShapeElement): StrokePoint[][] {
  const pt = (x: number, y: number): StrokePoint => ({ x, y, pressure: 0.5 });
  const { x1, y1, x2, y2 } = el;
  if (el.shape === 'line') {
    return [[pt(x1, y1), pt(x2, y2)]];
  }
  if (el.shape === 'arrow') {
    const angle = Math.atan2(y2 - y1, x2 - x1);
    const head = Math.max(14, el.size * 4);
    const ax = x2 - head * Math.cos(angle - Math.PI / 6);
    const ay = y2 - head * Math.sin(angle - Math.PI / 6);
    const bx = x2 - head * Math.cos(angle + Math.PI / 6);
    const by = y2 - head * Math.sin(angle + Math.PI / 6);
    return [
      [pt(x1, y1), pt(x2, y2)],
      [pt(ax, ay), pt(x2, y2), pt(bx, by)],
    ];
  }
  if (el.shape === 'rect') {
    const rx1 = Math.min(x1, x2);
    const ry1 = Math.min(y1, y2);
    const rx2 = Math.max(x1, x2);
    const ry2 = Math.max(y1, y2);
    return [[pt(rx1, ry1), pt(rx2, ry1), pt(rx2, ry2), pt(rx1, ry2), pt(rx1, ry1)]];
  }
  if (el.shape === 'triangle') {
    const topX = (x1 + x2) * 0.5;
    const topY = Math.min(y1, y2);
    const botY = Math.max(y1, y2);
    const leftX = Math.min(x1, x2);
    const rightX = Math.max(x1, x2);
    return [[pt(topX, topY), pt(rightX, botY), pt(leftX, botY), pt(topX, topY)]];
  }
  // Ellipse approximated by 36 smooth segments
  const cx = (x1 + x2) * 0.5;
  const cy = (y1 + y2) * 0.5;
  const rx = Math.abs(x2 - x1) * 0.5;
  const ry = Math.abs(y2 - y1) * 0.5;
  const ring: StrokePoint[] = [];
  const steps = 36;
  for (let i = 0; i <= steps; i++) {
    const rad = (i / steps) * Math.PI * 2;
    ring.push(pt(cx + Math.cos(rad) * rx, cy + Math.sin(rad) * ry));
  }
  return [ring];
}

export function eraseElementsPartialAtPoint(
  elements: BoardElement[],
  cx: number,
  cy: number,
  radius: number,
  zoneIndex?: number,
): BoardElement[] {
  let changed = false;
  const out: BoardElement[] = [];

  for (const el of elements) {
    if (isElementLocked(el)) {
      out.push(el);
      continue;
    }
    if (zoneIndex !== undefined && (el.type === 'stroke' || el.type === 'shape')) {
      if (el.zoneIndex !== undefined && el.zoneIndex !== zoneIndex) {
        out.push(el);
        continue;
      }
    }
    if (!doesCircleHitElement(el, cx, cy, radius)) {
      out.push(el);
      continue;
    }

    changed = true;
    if (el.type === 'stroke') {
      const rEff = radius + el.size * 0.4;
      const pieces = clipPolylineOutsideCircle(el.points, cx, cy, rEff);
      pieces.forEach((pts, idx) => {
        partialSplitSeq += 1;
        out.push({
          ...el,
          id: idx === 0 ? el.id : `${el.id}-s${partialSplitSeq.toString(36)}`,
          points: pts,
        });
      });
    } else if (el.type === 'shape') {
      const rEff = radius + el.size * 0.4;
      const rings = shapeToPolylines(el);
      for (const ring of rings) {
        const pieces = clipPolylineOutsideCircle(ring, cx, cy, rEff);
        for (const pts of pieces) {
          partialSplitSeq += 1;
          const strokePiece: StrokeElement = {
            id: `${el.id}-s${partialSplitSeq.toString(36)}`,
            type: 'stroke',
            tool: 'pen',
            color: el.color,
            size: el.size,
            opacity: 1,
            zoneIndex: el.zoneIndex,
            points: pts,
          };
          out.push(strokePiece);
        }
      }
    }
    // Unlocked text/snip images touched by eraser are removed
  }

  return changed ? out : elements;
}

export function normalizeRect(x1: number, y1: number, x2: number, y2: number): RectBounds {
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1),
  };
}

export function hitTestElementsInRect(elements: BoardElement[], rect: RectBounds): string[] {
  const ids: string[] = [];
  for (const el of elements) {
    if (isElementLocked(el)) continue;
    if (rectsIntersect(getElementBounds(el), rect)) {
      ids.push(el.id);
    }
  }
  return ids;
}

export function translateElements(
  elements: BoardElement[],
  selectedIds: Set<string>,
  dx: number,
  dy: number,
): BoardElement[] {
  if (selectedIds.size === 0 || (dx === 0 && dy === 0)) return elements;
  return elements.map((el) => {
    if (!selectedIds.has(el.id) || isElementLocked(el)) return el;
    switch (el.type) {
      case 'stroke':
        return {
          ...el,
          points: el.points.map((p) => ({ x: p.x + dx, y: p.y + dy, pressure: p.pressure })),
        };
      case 'shape':
        return {
          ...el,
          x1: el.x1 + dx,
          y1: el.y1 + dy,
          x2: el.x2 + dx,
          y2: el.y2 + dy,
        };
      case 'text':
      case 'image':
        return { ...el, x: el.x + dx, y: el.y + dy };
    }
  });
}
