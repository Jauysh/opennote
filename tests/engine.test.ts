import { describe, expect, it, vi } from 'vitest';
import {
  classifyPointerGesture,
  computeTwoFingerTransform,
  screenToWorld,
} from '../src/engine/gestures';
import {
  eraseElementsAtPoint,
  eraseElementsPartialAtPoint,
  getElementBounds,
  hitTestElementsInRect,
  translateElements,
} from '../src/engine/geometry';
import {
  buildSmoothStrokeSvgPath,
  drawWetInkIncremental,
  getEffectiveCanvasDpr,
} from '../src/engine/renderer';
import { BoardStore } from '../src/engine/store';
import type { ImageElement, ShapeElement, StrokeElement } from '../src/engine/types';

describe('IR Touch & Palm Erase classification', () => {
  it('detects wide infrared touch patch as palm eraser with proportional radius', () => {
    const res = classifyPointerGesture(
      {
        pointerId: 1,
        pointerType: 'touch',
        clientX: 400,
        clientY: 300,
        width: 82,
        height: 74,
        pressure: 0.5,
      },
      1280,
    );
    expect(res.kind).toBe('palm-erase');
    expect(res.eraserRadius).toBeGreaterThanOrEqual(45);
  });

  it('ignores fixed 75px physical-pixel touch boxes from legacy IR frames across DPI viewports', () => {
    const samples: [number, number][] = [
      [50, 1280],
      [56, 1422],
      [75, 1920],
    ];
    for (const [size, vpWidth] of samples) {
      const res = classifyPointerGesture(
        {
          pointerId: 4,
          pointerType: 'touch',
          clientX: 250,
          clientY: 250,
          width: size,
          height: size,
          pressure: 0.5,
        },
        vpWidth,
      );
      expect(res.kind).toBe('primary');
    }
  });

  it('disables palm erase completely when the user or policy turns it off', () => {
    const res = classifyPointerGesture(
      {
        pointerId: 5,
        pointerType: 'touch',
        clientX: 300,
        clientY: 300,
        width: 120,
        height: 120,
        pressure: 0.5,
      },
      1280,
      false,
    );
    expect(res.kind).toBe('primary');
  });

  it('treats thin touch or stylus as normal drawing input', () => {
    const stylus = classifyPointerGesture({
      pointerId: 2,
      pointerType: 'pen',
      clientX: 100,
      clientY: 200,
      width: 60, // even if pen driver reports strange width, pen type is never palm
      height: 60,
      pressure: 0.7,
    });
    expect(stylus.kind).toBe('primary');

    const finger = classifyPointerGesture({
      pointerId: 3,
      pointerType: 'touch',
      clientX: 100,
      clientY: 200,
      width: 14,
      height: 14,
      pressure: 0.5,
    });
    expect(finger.kind).toBe('primary');
  });

  it('computes 2-finger pan and pinch-zoom smoothly within bounds', () => {
    const next = computeTwoFingerTransform(
      { panX: 0, panY: 0, scale: 1 },
      { x: 100, y: 100 },
      { x: 200, y: 100 },
      { x: 110, y: 120 },
      { x: 310, y: 120 },
    );
    expect(next.scale).toBeCloseTo(2.0, 2);
    expect(Number.isFinite(next.panX)).toBe(true);
    expect(Number.isFinite(next.panY)).toBe(true);

    const world = screenToWorld(310, 120, next);
    expect(world.x).toBeCloseTo(200, 1);
    expect(world.y).toBeCloseTo(100, 1);
  });
});

describe('Eraser & Lasso Hit-Testing (preserving locked PDF backgrounds)', () => {
  const stroke: StrokeElement = {
    id: 's1',
    type: 'stroke',
    tool: 'pen',
    color: '#ffffff',
    size: 4,
    opacity: 1,
    points: [
      { x: 50, y: 50, pressure: 0.5 },
      { x: 150, y: 50, pressure: 0.5 },
    ],
  };

  const pdfBg: ImageElement = {
    id: 'pdf-page-1',
    type: 'image',
    x: 0,
    y: 0,
    width: 1200,
    height: 800,
    dataUrl: 'data:image/png;base64,AAA',
    locked: true,
  };

  const rectShape: ShapeElement = {
    id: 'sh1',
    type: 'shape',
    shape: 'rect',
    x1: 300,
    y1: 300,
    x2: 450,
    y2: 420,
    color: '#ffd43b',
    size: 3,
  };

  it('erases intersecting ink stroke without erasing locked PDF background image', () => {
    const remaining = eraseElementsAtPoint([pdfBg, stroke, rectShape], 100, 52, 20);
    expect(remaining.map((e) => e.id)).toEqual(['pdf-page-1', 'sh1']);
  });

  it('splits a long stroke cleanly into two segments with partial vector eraser while preserving locked PDF', () => {
    const longLine: StrokeElement = {
      id: 'long-1',
      type: 'stroke',
      tool: 'pen',
      color: '#EF4444',
      size: 4,
      opacity: 1,
      points: [
        { x: 0, y: 100, pressure: 0.5 },
        { x: 500, y: 100, pressure: 0.5 },
      ],
    };
    const after = eraseElementsPartialAtPoint([pdfBg, longLine], 250, 100, 20);
    // pdfBg remains untouched + longLine is split into left & right segments!
    expect(after).toHaveLength(3);
    expect(after[0].id).toBe('pdf-page-1');
    const leftSeg = after[1] as StrokeElement;
    const rightSeg = after[2] as StrokeElement;
    expect(leftSeg.points[0].x).toBeCloseTo(0, 1);
    expect(leftSeg.points[leftSeg.points.length - 1].x).toBeLessThan(232);
    expect(rightSeg.points[0].x).toBeGreaterThan(268);
    expect(rightSeg.points[rightSeg.points.length - 1].x).toBeCloseTo(500, 1);
  });

  it('partially erases one edge of a rectangle shape without deleting the other three sides', () => {
    const after = eraseElementsPartialAtPoint([rectShape], 375, 300, 15);
    expect(after.length).toBeGreaterThanOrEqual(1);
    // Bottom edge y=420 must still exist in the remaining stroke points
    const hasBottomEdge = after.some(
      (el) => el.type === 'stroke' && el.points.some((p) => Math.abs(p.y - 420) < 1),
    );
    expect(hasBottomEdge).toBe(true);
  });

  it('selects unlocked elements inside lasso rectangle and moves them cleanly', () => {
    const hitIds = hitTestElementsInRect([pdfBg, stroke, rectShape], {
      x: 40,
      y: 40,
      width: 130,
      height: 30,
    });
    expect(hitIds).toEqual(['s1']);

    const moved = translateElements([pdfBg, stroke], new Set(hitIds), 25, -10);
    const movedStroke = moved[1] as StrokeElement;
    expect(movedStroke.points[0]).toEqual({ x: 75, y: 40, pressure: 0.5 });
    expect((moved[0] as ImageElement).x).toBe(0);
  });
});

describe('BoardStore Undo/Redo, Multi-Page, and Clear (keeping locked PDF)', () => {
  it('initializes with default OpenNode dark-green chalkboard and supports undo/redo', () => {
    const store = new BoardStore();
    expect(store.activePage.background).toBe('chalk-green');
    expect(store.canUndo).toBe(false);

    const stroke: StrokeElement = {
      id: 'st-1',
      type: 'stroke',
      tool: 'pen',
      color: '#ffffff',
      size: 4,
      opacity: 1,
      points: [
        { x: 10, y: 10, pressure: 0.5 },
        { x: 40, y: 40, pressure: 0.5 },
      ],
    };

    store.addElement(stroke);
    expect(store.activePage.elements).toHaveLength(1);
    expect(store.canUndo).toBe(true);

    store.undo();
    expect(store.activePage.elements).toHaveLength(0);
    expect(store.canRedo).toBe(true);

    store.redo();
    expect(store.activePage.elements).toHaveLength(1);
  });

  it('clears annotations while preserving locked PDF slide background', () => {
    const store = new BoardStore();
    store.addElement({
      id: 'bg-1',
      type: 'image',
      x: 0,
      y: 0,
      width: 1000,
      height: 700,
      dataUrl: 'data:image/png;base64,BBB',
      locked: true,
    });
    store.addElement({
      id: 'ink-1',
      type: 'stroke',
      tool: 'pen',
      color: '#fff',
      size: 4,
      opacity: 1,
      points: [{ x: 20, y: 20, pressure: 0.5 }],
    });

    store.clearActivePageInk();
    expect(store.activePage.elements.map((e) => e.id)).toEqual(['bg-1']);

    store.undo();
    expect(store.activePage.elements).toHaveLength(2);
  });

  it('supports adding, navigating, and serializing multi-page lessons', () => {
    const store = new BoardStore();
    store.setBackground('chalk-dark', 'grid');
    const p2Index = store.addPage();
    expect(p2Index).toBe(1);
    expect(store.doc.pages).toHaveLength(2);
    // New page inherits teacher's chosen board theme & grid pattern!
    expect(store.activePage.background).toBe('chalk-dark');
    expect(store.activePage.pattern).toBe('grid');

    const json = store.serialize();
    const restored = BoardStore.deserialize(json);
    expect(restored.doc.pages).toHaveLength(2);
    expect(restored.activePage.pattern).toBe('grid');
  });

  it('resets to a clean single-page board for a new teacher/lesson with zero leftover undo history', () => {
    const store = new BoardStore();
    store.addElement({
      id: 'st-old',
      type: 'stroke',
      tool: 'pen',
      color: '#ffffff',
      size: 4,
      opacity: 1,
      points: [{ x: 12, y: 12, pressure: 0.5 }],
    });
    store.addPage();
    store.addPage();
    expect(store.doc.pages).toHaveLength(3);

    store.resetNewLesson('notebook-white');
    expect(store.doc.pages).toHaveLength(1);
    expect(store.doc.activePageIndex).toBe(0);
    expect(store.activePage.background).toBe('notebook-white');
    expect(store.activePage.pattern).toBe('none');
    expect(store.activePage.elements).toHaveLength(0);
    expect(store.canUndo).toBe(false);
    expect(store.canRedo).toBe(false);
  });
});

describe('v1.0.2 4K Smartboard DPR Cap, O(1) Bounds Cache & Wet/Dry Quadratic Ink', () => {
  it('caps physical canvas width to <= 2160 on 4K boards while preserving crisp native Full HD', () => {
    // A101-SMART / A302-SMART: 3840x2160 @ 150% DPI (2560 CSS width, 1.5x raw DPR)
    const a101Dpr = getEffectiveCanvasDpr(2560, 1.5);
    expect(Math.round(2560 * a101Dpr)).toBeLessThanOrEqual(2160);

    // A201-SMART: 3840x2160 @ 300% DPI (1280 CSS width, 3.0x raw DPR)
    const a201Dpr = getEffectiveCanvasDpr(1280, 3.0);
    expect(Math.round(1280 * a201Dpr)).toBeLessThanOrEqual(2160);

    // B301-SMART: 4096x2160 @ 300% DPI (1365 CSS width, 3.0x raw DPR)
    const b301Dpr = getEffectiveCanvasDpr(1365, 3.0);
    expect(Math.round(1365 * b301Dpr)).toBeLessThanOrEqual(2160);

    // Full HD 1920x1080 @ 100% and @ 150% render at exact native 1920px width
    expect(Math.round(1920 * getEffectiveCanvasDpr(1920, 1.0))).toBe(1920);
    expect(Math.round(1280 * getEffectiveCanvasDpr(1280, 1.5))).toBe(1920);
  });

  it('caches stroke bounds via WeakMap and invalidates cleanly when points grow', () => {
    const stroke: StrokeElement = {
      id: 'cache-s1',
      type: 'stroke',
      tool: 'pen',
      color: '#FFFFFF',
      size: 4,
      opacity: 1,
      points: [
        { x: 10, y: 20, pressure: 0.5 },
        { x: 50, y: 60, pressure: 0.5 },
      ],
    };

    const first = getElementBounds(stroke);
    const second = getElementBounds(stroke);
    expect(second).toBe(first);
    expect(first).toEqual({ x: 8, y: 18, width: 44, height: 44 });

    stroke.points.push({ x: 110, y: 120, pressure: 0.5 });
    const updated = getElementBounds(stroke);
    expect(updated).not.toBe(first);
    expect(updated).toEqual({ x: 8, y: 18, width: 104, height: 104 });
  });

  it('advances Wet Ink cursor incrementally (0 -> 1 -> 2 -> 4) without clearing the canvas', () => {
    const clearRectSpy = vi.fn();
    const quadSpy = vi.fn();
    const mockCtx = {
      save: vi.fn(),
      restore: vi.fn(),
      setTransform: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      quadraticCurveTo: quadSpy,
      stroke: vi.fn(),
      clearRect: clearRectSpy,
      strokeStyle: '',
      lineWidth: 0,
      lineCap: 'round',
      lineJoin: 'round',
      globalAlpha: 1,
    } as unknown as CanvasRenderingContext2D;

    const stroke: StrokeElement = {
      id: 'wet-1',
      type: 'stroke',
      tool: 'pen',
      color: '#FACC15',
      size: 4,
      opacity: 1,
      points: [{ x: 10, y: 10, pressure: 0.5 }],
    };

    const vp = { panX: 0, panY: 0, scale: 1 };
    let cursor = drawWetInkIncremental(mockCtx, 1, vp, stroke, 0);
    expect(cursor).toBe(1);

    stroke.points.push({ x: 20, y: 14, pressure: 0.5 });
    cursor = drawWetInkIncremental(mockCtx, 1, vp, stroke, cursor);
    expect(cursor).toBe(2);

    stroke.points.push({ x: 30, y: 20, pressure: 0.5 });
    stroke.points.push({ x: 44, y: 32, pressure: 0.5 });
    cursor = drawWetInkIncremental(mockCtx, 1, vp, stroke, cursor);
    expect(cursor).toBe(4);
    expect(quadSpy).toHaveBeenCalledTimes(2);
    expect(clearRectSpy).not.toHaveBeenCalled();

    const svg = buildSmoothStrokeSvgPath(stroke);
    expect(svg.startsWith('M 10.00 10.00 L ')).toBe(true);
    expect(svg).toContain(' Q ');
    expect(svg).toContain(' L 44.00 32.00');
  });
});
