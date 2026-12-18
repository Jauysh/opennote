import { createId } from './store';
import type {
  GridPattern,
  ImageElement,
  PrimaryTemplateId,
  RectBounds,
} from './types';

export interface LineSeg {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface NotebookPrimitives {
  solidLines: LineSeg[];
  slantLines: LineSeg[];
  dashedLines: LineSeg[];
  accentLines: LineSeg[];
  axisLines: LineSeg[];
  dots: { x: number; y: number }[];
  marginLine: LineSeg | null;
}

export interface NotebookPresetMeta {
  pattern: GridPattern;
  defaultMargin: boolean;
}

export const NOTEBOOK_PRESETS: NotebookPresetMeta[] = [
  { pattern: 'none', defaultMargin: false },
  { pattern: 'primary-slanted', defaultMargin: true },
  { pattern: 'primary-slanted-60', defaultMargin: true },
  { pattern: 'primary-type2', defaultMargin: true },
  { pattern: 'ruled', defaultMargin: true },
  { pattern: 'grid-large', defaultMargin: true },
  { pattern: 'grid', defaultMargin: true },
  { pattern: 'english-4line', defaultMargin: false },
  { pattern: 'music-staff', defaultMargin: false },
  { pattern: 'dots', defaultMargin: false },
  { pattern: 'axes', defaultMargin: false },
];

export const MARGIN_WORLD_X = 128;
const COT_65_DEG = Math.cos((65 * Math.PI) / 180) / Math.sin((65 * Math.PI) / 180);
const COT_60_DEG = Math.cos((60 * Math.PI) / 180) / Math.sin((60 * Math.PI) / 180);

function snapStart(minVal: number, step: number): number {
  return Math.floor(minVal / step) * step;
}

export function computeNotebookPrimitives(
  pattern: GridPattern,
  bounds: RectBounds,
  showMargin: boolean,
): NotebookPrimitives {
  const out: NotebookPrimitives = {
    solidLines: [],
    slantLines: [],
    dashedLines: [],
    accentLines: [],
    axisLines: [],
    dots: [],
    marginLine: null,
  };

  const xMin = bounds.x;
  const yMin = bounds.y;
  const xMax = bounds.x + bounds.width;
  const yMax = bounds.y + bounds.height;

  if (showMargin && MARGIN_WORLD_X >= xMin - 40 && MARGIN_WORLD_X <= xMax + 40) {
    out.marginLine = { x1: MARGIN_WORLD_X, y1: yMin, x2: MARGIN_WORLD_X, y2: yMax };
  }

  if (pattern === 'none') return out;

  if (pattern === 'grid' || pattern === 'grid-large' || pattern === 'axes') {
    const step = pattern === 'grid-large' ? 80 : 44;
    for (let x = snapStart(xMin, step); x <= xMax; x += step) {
      out.solidLines.push({ x1: x, y1: yMin, x2: x, y2: yMax });
    }
    for (let y = snapStart(yMin, step); y <= yMax; y += step) {
      out.solidLines.push({ x1: xMin, y1: y, x2: xMax, y2: y });
    }
    if (pattern === 'axes') {
      const ox = 960;
      const oy = 540;
      if (oy >= yMin && oy <= yMax) {
        out.axisLines.push({ x1: xMin, y1: oy, x2: xMax, y2: oy });
      }
      if (ox >= xMin && ox <= xMax) {
        out.axisLines.push({ x1: ox, y1: yMin, x2: ox, y2: yMax });
      }
    }
    return out;
  }

  if (pattern === 'ruled') {
    const step = 62;
    for (let y = snapStart(yMin, step); y <= yMax; y += step) {
      out.solidLines.push({ x1: xMin, y1: y, x2: xMax, y2: y });
    }
    return out;
  }

  if (pattern === 'primary-slanted') {
    // Authentic Caiet Tip I / Узкая косая линейка (65°)
    const band = 156;
    for (let base = snapStart(yMin, band) - band; base <= yMax + band; base += band) {
      const yAsc = base + 18;
      const yTop = base + 58;
      const yBot = base + 98;
      const yDesc = base + 138;
      if (yAsc >= yMin && yAsc <= yMax) {
        out.dashedLines.push({ x1: xMin, y1: yAsc, x2: xMax, y2: yAsc });
      }
      if (yTop >= yMin && yTop <= yMax) {
        out.solidLines.push({ x1: xMin, y1: yTop, x2: xMax, y2: yTop });
      }
      if (yBot >= yMin && yBot <= yMax) {
        out.solidLines.push({ x1: xMin, y1: yBot, x2: xMax, y2: yBot });
      }
      if (yDesc >= yMin && yDesc <= yMax) {
        out.dashedLines.push({ x1: xMin, y1: yDesc, x2: xMax, y2: yDesc });
      }
    }

    // 65° slant lines running bottom-left to top-right
    const slantStep = 136;
    const totalShiftX = (yMax - yMin) * COT_65_DEG;
    const startX = snapStart(xMin - totalShiftX, slantStep) - slantStep;
    for (let xBot = startX; xBot <= xMax + totalShiftX + slantStep; xBot += slantStep) {
      const xTop = xBot + totalShiftX;
      const seg = { x1: xBot, y1: yMax, x2: xTop, y2: yMin };
      out.slantLines.push(seg);
      out.solidLines.push(seg);
    }
    return out;
  }

  if (pattern === 'primary-slanted-60') {
    // Dense 60° slanted handwriting grid (1:1:1 dotted-solid-solid equal bands + tight 60° slant cells)
    const rowH = 44;
    const band = rowH * 3;
    for (let base = snapStart(yMin, band) - band; base <= yMax + band; base += band) {
      const yMid = base;
      const yTop = base + rowH;
      const yBot = base + rowH * 2;
      if (yMid >= yMin && yMid <= yMax) {
        out.dashedLines.push({ x1: xMin, y1: yMid, x2: xMax, y2: yMid });
      }
      if (yTop >= yMin && yTop <= yMax) {
        out.solidLines.push({ x1: xMin, y1: yTop, x2: xMax, y2: yTop });
      }
      if (yBot >= yMin && yBot <= yMax) {
        out.solidLines.push({ x1: xMin, y1: yBot, x2: xMax, y2: yBot });
      }
    }

    // Dense 60° slant lines running bottom-left to top-right
    const slantStep = 40;
    const totalShiftX = (yMax - yMin) * COT_60_DEG;
    const startX = snapStart(xMin - totalShiftX, slantStep) - slantStep;
    for (let xBot = startX; xBot <= xMax + totalShiftX + slantStep; xBot += slantStep) {
      const xTop = xBot + totalShiftX;
      const seg = { x1: xBot, y1: yMax, x2: xTop, y2: yMin };
      out.slantLines.push(seg);
      out.solidLines.push(seg);
    }
    return out;
  }

  if (pattern === 'primary-type2') {
    // Caiet Tip II / 2nd-grade narrow double-line + dashed ascender
    const band = 128;
    for (let base = snapStart(yMin, band) - band; base <= yMax + band; base += band) {
      const yCap = base + 20;
      const yTop = base + 60;
      const yBot = base + 98;
      if (yCap >= yMin && yCap <= yMax) {
        out.dashedLines.push({ x1: xMin, y1: yCap, x2: xMax, y2: yCap });
      }
      if (yTop >= yMin && yTop <= yMax) {
        out.solidLines.push({ x1: xMin, y1: yTop, x2: xMax, y2: yTop });
      }
      if (yBot >= yMin && yBot <= yMax) {
        out.solidLines.push({ x1: xMin, y1: yBot, x2: xMax, y2: yBot });
      }
    }
    return out;
  }

  if (pattern === 'english-4line') {
    const band = 148;
    for (let base = snapStart(yMin, band) - band; base <= yMax + band; base += band) {
      const y1 = base + 24;
      const y2 = base + 56;
      const y3 = base + 92; // Red baseline
      const y4 = base + 124;
      if (y1 >= yMin && y1 <= yMax) out.solidLines.push({ x1: xMin, y1, x2: xMax, y2: y1 });
      if (y2 >= yMin && y2 <= yMax) out.solidLines.push({ x1: xMin, y1: y2, x2: xMax, y2: y2 });
      if (y3 >= yMin && y3 <= yMax) out.accentLines.push({ x1: xMin, y1: y3, x2: xMax, y2: y3 });
      if (y4 >= yMin && y4 <= yMax) out.solidLines.push({ x1: xMin, y1: y4, x2: xMax, y2: y4 });
    }
    return out;
  }

  if (pattern === 'music-staff') {
    const staffPeriod = 172;
    const gap = 18;
    for (let base = snapStart(yMin, staffPeriod) + 46; base + 4 * gap <= yMax; base += staffPeriod) {
      if (base < yMin) continue;
      for (let i = 0; i < 5; i++) {
        out.solidLines.push({ x1: xMin, y1: base + i * gap, x2: xMax, y2: base + i * gap });
      }
    }
    return out;
  }

  if (pattern === 'dots') {
    const step = 52;
    for (let x = snapStart(xMin, step); x <= xMax; x += step) {
      for (let y = snapStart(yMin, step); y <= yMax; y += step) {
        out.dots.push({ x, y });
      }
    }
  }

  return out;
}

export function getPatternPreviewSvg(pattern: GridPattern): string {
  const stroke = '#60A5FA';
  const red = '#F87171';
  switch (pattern) {
    case 'none':
      return `<svg viewBox="0 0 56 38"><rect x="2" y="2" width="52" height="34" rx="4" fill="none" stroke="rgba(255,255,255,0.2)"/></svg>`;
    case 'primary-slanted':
      return `<svg viewBox="0 0 56 38" stroke="${stroke}" stroke-width="1.2" fill="none">
        <line x1="2" y1="8" x2="54" y2="8" stroke-dasharray="2 2" opacity="0.6"/>
        <line x1="2" y1="15" x2="54" y2="15"/><line x1="2" y1="24" x2="54" y2="24"/>
        <line x1="2" y1="31" x2="54" y2="31" stroke-dasharray="2 2" opacity="0.6"/>
        <line x1="12" y1="36" x2="26" y2="2" opacity="0.75"/><line x1="28" y1="36" x2="42" y2="2" opacity="0.75"/>
        <line x1="48" y1="2" x2="48" y2="36" stroke="${red}" stroke-width="1.4"/>
      </svg>`;
    case 'primary-slanted-60':
      return `<svg viewBox="0 0 56 38" stroke="${stroke}" stroke-width="1.1" fill="none">
        <line x1="2" y1="5" x2="54" y2="5" stroke-dasharray="2 2" opacity="0.65"/>
        <line x1="2" y1="14" x2="54" y2="14"/><line x1="2" y1="23" x2="54" y2="23"/>
        <line x1="2" y1="32" x2="54" y2="32" stroke-dasharray="2 2" opacity="0.65"/>
        <line x1="2" y1="36" x2="21" y2="2" opacity="0.7"/><line x1="11" y1="36" x2="30" y2="2" opacity="0.7"/>
        <line x1="20" y1="36" x2="39" y2="2" opacity="0.7"/><line x1="29" y1="36" x2="48" y2="2" opacity="0.7"/>
        <line x1="38" y1="36" x2="54" y2="8" opacity="0.7"/>
        <line x1="48" y1="2" x2="48" y2="36" stroke="${red}" stroke-width="1.4"/>
      </svg>`;
    case 'primary-type2':
      return `<svg viewBox="0 0 56 38" stroke="${stroke}" stroke-width="1.2" fill="none">
        <line x1="2" y1="7" x2="54" y2="7" stroke-dasharray="2 2" opacity="0.6"/>
        <line x1="2" y1="14" x2="54" y2="14"/><line x1="2" y1="22" x2="54" y2="22"/>
        <line x1="2" y1="31" x2="54" y2="31"/>
        <line x1="48" y1="2" x2="48" y2="36" stroke="${red}" stroke-width="1.4"/>
      </svg>`;
    case 'ruled':
      return `<svg viewBox="0 0 56 38" stroke="${stroke}" stroke-width="1.2" fill="none">
        <line x1="2" y1="9" x2="54" y2="9"/><line x1="2" y1="19" x2="54" y2="19"/><line x1="2" y1="29" x2="54" y2="29"/>
        <line x1="48" y1="2" x2="48" y2="36" stroke="${red}" stroke-width="1.4"/>
      </svg>`;
    case 'grid-large':
      return `<svg viewBox="0 0 56 38" stroke="${stroke}" stroke-width="1.3" fill="none">
        <line x1="2" y1="13" x2="54" y2="13"/><line x1="2" y1="26" x2="54" y2="26"/>
        <line x1="15" y1="2" x2="15" y2="36"/><line x1="28" y1="2" x2="28" y2="36"/><line x1="41" y1="2" x2="41" y2="36"/>
        <line x1="49" y1="2" x2="49" y2="36" stroke="${red}" stroke-width="1.5"/>
      </svg>`;
    case 'grid':
      return `<svg viewBox="0 0 56 38" stroke="${stroke}" stroke-width="1" fill="none">
        <path d="M2 9h52M2 17h52M2 25h52M2 33h52M10 2v34M18 2v34M26 2v34M34 2v34M42 2v34"/>
        <line x1="49" y1="2" x2="49" y2="36" stroke="${red}" stroke-width="1.4"/>
      </svg>`;
    case 'english-4line':
      return `<svg viewBox="0 0 56 38" stroke="${stroke}" stroke-width="1.2" fill="none">
        <line x1="2" y1="7" x2="54" y2="7"/><line x1="2" y1="15" x2="54" y2="15"/>
        <line x1="2" y1="23" x2="54" y2="23" stroke="${red}"/><line x1="2" y1="31" x2="54" y2="31"/>
      </svg>`;
    case 'music-staff':
      return `<svg viewBox="0 0 56 38" stroke="${stroke}" stroke-width="1.1" fill="none">
        <path d="M2 9h52M2 14h52M2 19h52M2 24h52M2 29h52"/>
      </svg>`;
    case 'dots':
      return `<svg viewBox="0 0 56 38" fill="${stroke}">
        <circle cx="12" cy="10" r="1.8"/><circle cx="28" cy="10" r="1.8"/><circle cx="44" cy="10" r="1.8"/>
        <circle cx="12" cy="20" r="1.8"/><circle cx="28" cy="20" r="1.8"/><circle cx="44" cy="20" r="1.8"/>
        <circle cx="12" cy="30" r="1.8"/><circle cx="28" cy="30" r="1.8"/><circle cx="44" cy="30" r="1.8"/>
      </svg>`;
    case 'axes':
      return `<svg viewBox="0 0 56 38" stroke="${stroke}" stroke-width="1.4" fill="none">
        <line x1="4" y1="19" x2="52" y2="19"/><line x1="28" y1="3" x2="28" y2="35"/>
      </svg>`;
  }
}

export function buildPrimaryTemplateSvg(
  id: PrimaryTemplateId,
  darkBoard: boolean,
): { svg: string; width: number; height: number } {
  const fg = darkBoard ? '#F8FAFC' : '#1E293B';
  const accent = darkBoard ? '#34D399' : '#0284C7';
  const roof = darkBoard ? '#FACC15' : '#D97706';

  if (id === 'number-line-10' || id === 'number-line-20') {
    const maxN = id === 'number-line-10' ? 10 : 20;
    const W = 1360;
    const H = 200;
    const padX = 70;
    const span = W - padX * 2;
    const y = 115;
    let ticks = '';
    for (let i = 0; i <= maxN; i++) {
      const x = Math.round(padX + (i / maxN) * span);
      const tall = i % 5 === 0 ? 18 : 11;
      const fontSz = maxN === 10 ? 28 : 22;
      ticks += `<line x1="${x}" y1="${y - tall}" x2="${x}" y2="${y + tall}" stroke="${fg}" stroke-width="3.5" stroke-linecap="round"/>`;
      ticks += `<text x="${x}" y="${y + 52}" fill="${fg}" font-family="system-ui, sans-serif" font-size="${fontSz}" font-weight="800" text-anchor="middle">${i}</text>`;
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
      <line x1="${padX - 20}" y1="${y}" x2="${W - 24}" y2="${y}" stroke="${accent}" stroke-width="4.5" stroke-linecap="round"/>
      <polygon points="${W - 14},${y} ${W - 36},${y - 11} ${W - 36},${y + 11}" fill="${accent}"/>
      ${ticks}
    </svg>`;
    return { svg, width: W, height: H };
  }

  if (id === 'number-house') {
    const W = 440;
    const H = 620;
    let rows = '';
    for (let r = 0; r < 5; r++) {
      const ry = 200 + r * 78;
      rows += `<rect x="60" y="${ry}" width="160" height="78" fill="none" stroke="${fg}" stroke-width="3.5"/>`;
      rows += `<rect x="220" y="${ry}" width="160" height="78" fill="none" stroke="${fg}" stroke-width="3.5"/>`;
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
      <polygon points="220,24 38,200 402,200" fill="none" stroke="${roof}" stroke-width="5" stroke-linejoin="round"/>
      <circle cx="220" cy="134" r="44" fill="none" stroke="${accent}" stroke-width="4"/>
      ${rows}
    </svg>`;
    return { svg, width: W, height: H };
  }

  if (id === 'analog-clock') {
    const W = 520;
    const H = 520;
    const cx = 260;
    const cy = 260;
    const R = 225;
    let marks = '';
    for (let m = 0; m < 60; m++) {
      const a = ((m * 6 - 90) * Math.PI) / 180;
      const isHour = m % 5 === 0;
      const r1 = isHour ? R - 20 : R - 10;
      const w = isHour ? 4 : 1.8;
      marks += `<line x1="${(cx + Math.cos(a) * r1).toFixed(1)}" y1="${(cy + Math.sin(a) * r1).toFixed(1)}" x2="${(cx + Math.cos(a) * R).toFixed(1)}" y2="${(cy + Math.sin(a) * R).toFixed(1)}" stroke="${fg}" stroke-width="${w}" stroke-linecap="round"/>`;
    }
    for (let h = 1; h <= 12; h++) {
      const a = ((h * 30 - 90) * Math.PI) / 180;
      const nr = R - 50;
      marks += `<text x="${(cx + Math.cos(a) * nr).toFixed(1)}" y="${(cy + Math.sin(a) * nr + 11).toFixed(1)}" fill="${fg}" font-family="system-ui, sans-serif" font-size="32" font-weight="800" text-anchor="middle">${h}</text>`;
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
      <circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="${accent}" stroke-width="5"/>
      ${marks}
      <circle cx="${cx}" cy="${cy}" r="9" fill="${roof}"/>
    </svg>`;
    return { svg, width: W, height: H };
  }

  if (id === 'columns-2' || id === 'columns-3') {
    const cols = id === 'columns-2' ? 2 : 3;
    const W = 1280;
    const H = 720;
    let dividers = '';
    for (let c = 1; c < cols; c++) {
      const x = Math.round((W * c) / cols);
      dividers += `<line x1="${x}" y1="20" x2="${x}" y2="${H - 20}" stroke="${fg}" stroke-width="3.5"/>`;
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
      <rect x="20" y="20" width="${W - 40}" height="${H - 40}" rx="16" fill="none" stroke="${accent}" stroke-width="4"/>
      <line x1="20" y1="110" x2="${W - 20}" y2="110" stroke="${accent}" stroke-width="4"/>
      ${dividers}
    </svg>`;
    return { svg, width: W, height: H };
  }

  // venn-2
  const W = 1100;
  const H = 620;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
    <circle cx="390" cy="310" r="250" fill="none" stroke="${accent}" stroke-width="4.5"/>
    <circle cx="710" cy="310" r="250" fill="none" stroke="${roof}" stroke-width="4.5"/>
  </svg>`;
  return { svg, width: W, height: H };
}

export async function createPrimaryTemplateElement(
  id: PrimaryTemplateId,
  darkBoard: boolean,
  boardWidth: number,
  boardHeight: number,
): Promise<ImageElement> {
  const { svg, width, height } = buildPrimaryTemplateSvg(id, darkBoard);
  const scaleFit = Math.min(1, (boardWidth * 0.86) / width, (boardHeight * 0.76) / height);
  const dispW = Math.round(width * scaleFit);
  const dispH = Math.round(height * scaleFit);

  const svgBlob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = dispW * 2;
      canvas.height = dispH * 2;
      const ctx = canvas.getContext('2d')!;
      ctx.scale(2, 2);
      ctx.drawImage(img, 0, 0, dispW, dispH);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = (e) => {
      URL.revokeObjectURL(url);
      reject(e);
    };
    img.src = url;
  });

  return {
    id: createId(`tpl-${id}`),
    type: 'image',
    x: Math.round((boardWidth - dispW) * 0.5),
    y: Math.round((boardHeight - dispH) * 0.44),
    width: dispW,
    height: dispH,
    dataUrl,
    locked: true, // Protected from Palm Erase & Slide-to-Clear so students can write inside repeatedly!
  };
}
