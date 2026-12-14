import { getElementBounds } from './geometry';
import { computeNotebookPrimitives } from './notebooks';
import type {
  BackgroundTheme,
  BoardElement,
  BoardPage,
  GridPattern,
  RectBounds,
  ShapeElement,
  StrokeElement,
  ViewportTransform,
} from './types';

export const THEME_COLORS: Record<BackgroundTheme, string> = {
  'chalk-green': '#1B3B2B',
  'chalk-dark': '#181A20',
  'notebook-white': '#FCFDFF',
  'paper-warm': '#FAF7F0',
  white: '#FFFFFF',
  transparent: 'rgba(0, 0, 0, 0)',
};

export function isDarkTheme(theme: BackgroundTheme): boolean {
  return theme === 'chalk-green' || theme === 'chalk-dark';
}

export const MAX_PHYSICAL_CANVAS_WIDTH = 2160;

export function getEffectiveCanvasDpr(cssWidth: number, overrideRawDpr?: number): number {
  const raw =
    overrideRawDpr ?? ((typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1);
  const safeWidth = Math.max(320, cssWidth || 1920);
  const maxByPixels = MAX_PHYSICAL_CANVAS_WIDTH / safeWidth;
  return Math.max(0.5, Math.min(raw, 2, maxByPixels));
}

const MAX_LRU_IMAGES = 8;
const strokePathCache = new WeakMap<StrokeElement, { count: number; path: Path2D }>();
const imageCache = new Map<string, HTMLImageElement>();

function getLruCachedImage(
  src: string,
  onAsyncImageReady?: () => void,
): HTMLImageElement {
  const existing = imageCache.get(src);
  if (existing) {
    // Refresh LRU order
    imageCache.delete(src);
    imageCache.set(src, existing);
    return existing;
  }

  if (imageCache.size >= MAX_LRU_IMAGES) {
    const oldestKey = imageCache.keys().next().value;
    if (oldestKey !== undefined) {
      const evicted = imageCache.get(oldestKey);
      imageCache.delete(oldestKey);
      if (evicted) {
        evicted.onload = null;
        evicted.src = '';
      }
    }
  }

  const img = new Image();
  img.decoding = 'async';
  img.onload = () => onAsyncImageReady?.();
  img.src = src;
  imageCache.set(src, img);
  return img;
}

interface OffscreenBgCache {
  key: string;
  canvas: HTMLCanvasElement;
}
let bgPatternCache: OffscreenBgCache | null = null;

export function buildStrokePath2D(stroke: StrokeElement): Path2D | null {
  if (typeof Path2D === 'undefined') return null;
  const pts = stroke.points;
  const n = pts.length;
  if (n === 0) return null;
  const path = new Path2D();
  path.moveTo(pts[0].x, pts[0].y);
  if (n === 1) {
    path.lineTo(pts[0].x + 0.01, pts[0].y);
    return path;
  }
  if (n === 2) {
    path.lineTo(pts[1].x, pts[1].y);
    return path;
  }
  path.lineTo((pts[0].x + pts[1].x) * 0.5, (pts[0].y + pts[1].y) * 0.5);
  for (let i = 1; i < n - 1; i++) {
    const curr = pts[i];
    const next = pts[i + 1];
    path.quadraticCurveTo(curr.x, curr.y, (curr.x + next.x) * 0.5, (curr.y + next.y) * 0.5);
  }
  path.lineTo(pts[n - 1].x, pts[n - 1].y);
  return path;
}

export function buildSmoothStrokeSvgPath(stroke: StrokeElement): string {
  const pts = stroke.points;
  const n = pts.length;
  if (n === 0) return '';
  if (n === 1) {
    return `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)} L ${(pts[0].x + 0.01).toFixed(2)} ${pts[0].y.toFixed(2)}`;
  }
  if (n === 2) {
    return `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)} L ${pts[1].x.toFixed(2)} ${pts[1].y.toFixed(2)}`;
  }
  const parts: string[] = [
    `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`,
    `L ${((pts[0].x + pts[1].x) * 0.5).toFixed(2)} ${((pts[0].y + pts[1].y) * 0.5).toFixed(2)}`,
    'Q',
  ];
  for (let i = 1; i < n - 1; i++) {
    const curr = pts[i];
    const next = pts[i + 1];
    parts.push(
      `${curr.x.toFixed(2)} ${curr.y.toFixed(2)} ${((curr.x + next.x) * 0.5).toFixed(2)} ${((curr.y + next.y) * 0.5).toFixed(2)}`,
    );
  }
  parts.push(`L ${pts[n - 1].x.toFixed(2)} ${pts[n - 1].y.toFixed(2)}`);
  return parts.join(' ');
}

function getCachedStrokePath(stroke: StrokeElement): Path2D | null {
  const cached = strokePathCache.get(stroke);
  if (cached && cached.count === stroke.points.length) {
    return cached.path;
  }
  const path = buildStrokePath2D(stroke);
  if (!path) return null;
  strokePathCache.set(stroke, { count: stroke.points.length, path });
  return path;
}

function paintNotebookPatternDirect(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  theme: BackgroundTheme,
  pattern: GridPattern,
  vp: ViewportTransform,
  showMargin: boolean,
  boldLines: boolean,
): void {
  ctx.fillStyle = THEME_COLORS[theme];
  ctx.fillRect(0, 0, width, height);

  if (pattern === 'none' && !showMargin) {
    return;
  }

  const dark = isDarkTheme(theme);
  const isNotebookPaper = theme === 'notebook-white';

  const lineCol = dark
    ? boldLines
      ? 'rgba(255, 255, 255, 0.42)'
      : 'rgba(255, 255, 255, 0.20)'
    : isNotebookPaper
      ? boldLines
        ? 'rgba(37, 99, 235, 0.62)'
        : 'rgba(59, 130, 246, 0.36)'
      : boldLines
        ? 'rgba(30, 41, 59, 0.38)'
        : 'rgba(30, 41, 59, 0.18)';

  const dashedCol = dark
    ? boldLines
      ? 'rgba(255, 255, 255, 0.28)'
      : 'rgba(255, 255, 255, 0.14)'
    : boldLines
      ? 'rgba(59, 130, 246, 0.42)'
      : 'rgba(59, 130, 246, 0.24)';

  const redMarginCol = dark
    ? boldLines
      ? 'rgba(251, 113, 133, 0.90)'
      : 'rgba(251, 113, 133, 0.65)'
    : boldLines
      ? 'rgba(220, 38, 38, 0.85)'
      : 'rgba(239, 68, 68, 0.62)';

  const axisCol = dark ? 'rgba(255, 255, 255, 0.62)' : 'rgba(15, 23, 42, 0.68)';

  const worldBounds: RectBounds = {
    x: -vp.panX / vp.scale - 20,
    y: -vp.panY / vp.scale - 20,
    width: width / vp.scale + 40,
    height: height / vp.scale + 40,
  };

  const prims = computeNotebookPrimitives(pattern, worldBounds, showMargin);

  ctx.save();
  ctx.translate(vp.panX, vp.panY);
  ctx.scale(vp.scale, vp.scale);

  const baseLw = (boldLines ? 1.8 : 1.15) / vp.scale;

  if (prims.solidLines.length > 0) {
    ctx.strokeStyle = lineCol;
    ctx.lineWidth = baseLw;
    ctx.beginPath();
    for (const seg of prims.solidLines) {
      ctx.moveTo(seg.x1, seg.y1);
      ctx.lineTo(seg.x2, seg.y2);
    }
    ctx.stroke();
  }

  if (prims.dashedLines.length > 0) {
    ctx.strokeStyle = dashedCol;
    ctx.lineWidth = baseLw * 0.9;
    ctx.setLineDash([8 / vp.scale, 6 / vp.scale]);
    ctx.beginPath();
    for (const seg of prims.dashedLines) {
      ctx.moveTo(seg.x1, seg.y1);
      ctx.lineTo(seg.x2, seg.y2);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }

  if (prims.accentLines.length > 0) {
    ctx.strokeStyle = redMarginCol;
    ctx.lineWidth = baseLw * 1.15;
    ctx.beginPath();
    for (const seg of prims.accentLines) {
      ctx.moveTo(seg.x1, seg.y1);
      ctx.lineTo(seg.x2, seg.y2);
    }
    ctx.stroke();
  }

  if (prims.axisLines.length > 0) {
    ctx.strokeStyle = axisCol;
    ctx.lineWidth = 2.4 / vp.scale;
    ctx.beginPath();
    for (const seg of prims.axisLines) {
      ctx.moveTo(seg.x1, seg.y1);
      ctx.lineTo(seg.x2, seg.y2);
    }
    ctx.stroke();
  }

  if (prims.dots.length > 0) {
    ctx.fillStyle = lineCol;
    const r = (boldLines ? 2.6 : 1.9) / vp.scale;
    ctx.beginPath();
    for (const d of prims.dots) {
      ctx.moveTo(d.x + r, d.y);
      ctx.arc(d.x, d.y, r, 0, Math.PI * 2);
    }
    ctx.fill();
  }

  if (prims.marginLine) {
    ctx.strokeStyle = redMarginCol;
    ctx.lineWidth = (boldLines ? 2.6 : 1.9) / vp.scale;
    ctx.beginPath();
    ctx.moveTo(prims.marginLine.x1, prims.marginLine.y1);
    ctx.lineTo(prims.marginLine.x2, prims.marginLine.y2);
    ctx.stroke();
  }

  ctx.restore();
}

export function drawBackgroundAndPattern(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  theme: BackgroundTheme,
  pattern: GridPattern,
  vp: ViewportTransform,
  showMargin = false,
  boldLines = false,
): void {
  ctx.save();
  const dpr = getEffectiveCanvasDpr(width);

  if (theme === 'transparent') {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, Math.round(width * dpr), Math.round(height * dpr));
    ctx.restore();
    return;
  }

  if (pattern === 'none' && !showMargin) {
    ctx.fillStyle = THEME_COLORS[theme];
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
    return;
  }

  if (typeof document !== 'undefined') {
    const pw = Math.max(2, Math.round(width * dpr));
    const ph = Math.max(2, Math.round(height * dpr));
    const cacheKey = `${pw}x${ph}|${theme}|${pattern}|${showMargin ? 1 : 0}|${boldLines ? 1 : 0}|${vp.panX.toFixed(1)},${vp.panY.toFixed(1)},${vp.scale.toFixed(3)}`;

    if (!bgPatternCache || bgPatternCache.key !== cacheKey) {
      const off = bgPatternCache?.canvas ?? document.createElement('canvas');
      if (off.width !== pw || off.height !== ph) {
        off.width = pw;
        off.height = ph;
      }
      const octx = off.getContext('2d', { alpha: false });
      if (octx) {
        octx.setTransform(1, 0, 0, 1, 0, 0);
        octx.save();
        octx.scale(dpr, dpr);
        paintNotebookPatternDirect(
          octx,
          width,
          height,
          theme,
          pattern,
          vp,
          showMargin,
          boldLines,
        );
        octx.restore();
        bgPatternCache = { key: cacheKey, canvas: off };
      }
    }

    if (bgPatternCache) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(bgPatternCache.canvas, 0, 0);
      ctx.restore();
      ctx.restore();
      return;
    }
  }

  paintNotebookPatternDirect(ctx, width, height, theme, pattern, vp, showMargin, boldLines);
  ctx.restore();
}

function drawShape(ctx: CanvasRenderingContext2D, el: ShapeElement): void {
  ctx.save();
  ctx.strokeStyle = el.color;
  ctx.fillStyle = el.color;
  ctx.lineWidth = el.size;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const { x1, y1, x2, y2 } = el;
  ctx.beginPath();
  if (el.shape === 'line' || el.shape === 'arrow') {
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    if (el.shape === 'arrow') {
      const angle = Math.atan2(y2 - y1, x2 - x1);
      const head = Math.max(14, el.size * 4);
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(
        x2 - head * Math.cos(angle - Math.PI / 6),
        y2 - head * Math.sin(angle - Math.PI / 6),
      );
      ctx.lineTo(
        x2 - head * Math.cos(angle + Math.PI / 6),
        y2 - head * Math.sin(angle + Math.PI / 6),
      );
      ctx.closePath();
      ctx.fill();
    }
  } else if (el.shape === 'rect') {
    ctx.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
  } else if (el.shape === 'ellipse') {
    const cx = (x1 + x2) * 0.5;
    const cy = (y1 + y2) * 0.5;
    ctx.ellipse(cx, cy, Math.abs(x2 - x1) * 0.5, Math.abs(y2 - y1) * 0.5, 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (el.shape === 'triangle') {
    const midX = (x1 + x2) * 0.5;
    ctx.moveTo(midX, Math.min(y1, y2));
    ctx.lineTo(Math.max(x1, x2), Math.max(y1, y2));
    ctx.lineTo(Math.min(x1, x2), Math.max(y1, y2));
    ctx.closePath();
    ctx.stroke();
  }
  ctx.restore();
}

export function drawWetInkIncremental(
  ctx: CanvasRenderingContext2D,
  dpr: number,
  vp: ViewportTransform,
  stroke: StrokeElement,
  fromCursor: number,
  useLayerOpacity = false,
): number {
  const pts = stroke.points;
  const n = pts.length;
  if (n === 0 || (fromCursor >= n && fromCursor > 0)) return fromCursor;

  ctx.save();
  ctx.setTransform(dpr * vp.scale, 0, 0, dpr * vp.scale, dpr * vp.panX, dpr * vp.panY);
  ctx.strokeStyle = stroke.color;
  ctx.lineWidth = stroke.size;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalAlpha = useLayerOpacity ? 1 : stroke.opacity;
  ctx.beginPath();

  let cursor = fromCursor;
  if (cursor === 0) {
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo(pts[0].x + 0.01, pts[0].y);
    cursor = 1;
  }
  if (cursor === 1 && n >= 2) {
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo((pts[0].x + pts[1].x) * 0.5, (pts[0].y + pts[1].y) * 0.5);
    cursor = 2;
  }
  while (cursor < n) {
    const p0 = pts[cursor - 2];
    const p1 = pts[cursor - 1];
    const p2 = pts[cursor];
    ctx.moveTo((p0.x + p1.x) * 0.5, (p0.y + p1.y) * 0.5);
    ctx.quadraticCurveTo(p1.x, p1.y, (p1.x + p2.x) * 0.5, (p1.y + p2.y) * 0.5);
    cursor += 1;
  }
  ctx.stroke();
  ctx.restore();
  return cursor;
}

export function stampElementOnBoard(
  ctx: CanvasRenderingContext2D,
  cssWidth: number,
  el: BoardElement,
  vp: ViewportTransform,
): void {
  const dpr = getEffectiveCanvasDpr(cssWidth);
  ctx.save();
  ctx.setTransform(dpr * vp.scale, 0, 0, dpr * vp.scale, dpr * vp.panX, dpr * vp.panY);
  drawElement(ctx, el, undefined, true);
  ctx.restore();
}

export function drawElement(
  ctx: CanvasRenderingContext2D,
  el: BoardElement,
  onAsyncImageReady?: () => void,
  useCache = true,
): void {
  if (el.type === 'stroke') {
    if (el.points.length === 0) return;
    ctx.save();
    ctx.strokeStyle = el.color;
    ctx.lineWidth = el.size;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalAlpha = el.opacity;
    if (useCache && typeof Path2D !== 'undefined') {
      const path = getCachedStrokePath(el);
      if (path) ctx.stroke(path);
    } else {
      const pts = el.points;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      if (pts.length === 1) {
        ctx.lineTo(pts[0].x + 0.01, pts[0].y);
      } else if (pts.length === 2) {
        ctx.lineTo(pts[1].x, pts[1].y);
      } else {
        ctx.lineTo((pts[0].x + pts[1].x) * 0.5, (pts[0].y + pts[1].y) * 0.5);
        for (let i = 1; i < pts.length - 1; i++) {
          const c = pts[i];
          const nx = pts[i + 1];
          ctx.quadraticCurveTo(c.x, c.y, (c.x + nx.x) * 0.5, (c.y + nx.y) * 0.5);
        }
        ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
      }
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  if (el.type === 'shape') {
    drawShape(ctx, el);
    return;
  }

  if (el.type === 'text') {
    ctx.save();
    ctx.fillStyle = el.color;
    ctx.font = `600 ${el.fontSize}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    const lines = el.text.split('\n');
    lines.forEach((line, idx) => {
      ctx.fillText(line, el.x, el.y + idx * el.fontSize * 1.25);
    });
    ctx.restore();
    return;
  }

  if (el.type === 'image') {
    const img = getLruCachedImage(el.dataUrl, onAsyncImageReady);
    if (img.complete && img.naturalWidth > 0) {
      ctx.drawImage(img, el.x, el.y, el.width, el.height);
    }
  }
}

export function renderBoardPage(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  page: BoardPage,
  vp: ViewportTransform,
  selectedIds: Set<string>,
  onAsyncImageReady?: () => void,
  overrideBg?: BackgroundTheme,
): void {
  const dpr = getEffectiveCanvasDpr(width);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.save();
  ctx.scale(dpr, dpr);

  drawBackgroundAndPattern(
    ctx,
    width,
    height,
    overrideBg ?? page.background,
    page.pattern,
    vp,
    Boolean(page.showMargin),
    Boolean(page.boldLines),
  );

  ctx.save();
  ctx.translate(vp.panX, vp.panY);
  ctx.scale(vp.scale, vp.scale);

  // Viewport frustum culling in world space (skips off-screen elements in O(1))
  const viewMinX = -vp.panX / vp.scale - 60;
  const viewMinY = -vp.panY / vp.scale - 60;
  const viewMaxX = (width - vp.panX) / vp.scale + 60;
  const viewMaxY = (height - vp.panY) / vp.scale + 60;

  for (const el of page.elements) {
    const b: RectBounds = getElementBounds(el);
    if (
      b.x + b.width < viewMinX ||
      b.x > viewMaxX ||
      b.y + b.height < viewMinY ||
      b.y > viewMaxY
    ) {
      continue;
    }

    drawElement(ctx, el, onAsyncImageReady, true);
    if (selectedIds.has(el.id)) {
      ctx.save();
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = 2 / vp.scale;
      ctx.setLineDash([6 / vp.scale, 4 / vp.scale]);
      ctx.strokeRect(b.x - 4, b.y - 4, b.width + 8, b.height + 8);
      ctx.restore();
    }
  }

  ctx.restore();
  ctx.restore();
}
