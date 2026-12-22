import type { PDFDocument, PDFFont, PDFPage } from 'pdf-lib';
import { computeNotebookPrimitives } from '../engine/notebooks';
import { createId } from '../engine/store';
import { THEME_COLORS, isDarkTheme } from '../engine/renderer';
import { registerBinaryImageAsset, resolveImageBytesFast } from '../storage/autosave';
import type {
  BackgroundTheme,
  BoardDocument,
  BoardPage,
  ImageElement,
} from '../engine/types';

export interface PdfExportOptions {
  printFriendlyWhite?: boolean;
  pageWidth?: number;
  pageHeight?: number;
  evaluationNotice?: string;
}

function hexToRgb01(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16) / 255;
    const g = parseInt(clean[1] + clean[1], 16) / 255;
    const b = parseInt(clean[2] + clean[2], 16) / 255;
    return { r, g, b };
  }
  const num = parseInt(clean.slice(0, 6), 16);
  if (Number.isNaN(num)) return { r: 1, g: 1, b: 1 };
  return {
    r: ((num >> 16) & 255) / 255,
    g: ((num >> 8) & 255) / 255,
    b: (num & 255) / 255,
  };
}

function resolveExportInkColor(
  rgbFn: typeof import('pdf-lib').rgb,
  hex: string,
  printFriendly: boolean,
  pageBg: BackgroundTheme,
) {
  const upper = hex.toUpperCase();
  if (printFriendly && isDarkTheme(pageBg)) {
    if (upper === '#FFFFFF' || upper === '#FFF' || upper === '#F8FAFC') {
      return rgbFn(0.08, 0.11, 0.16);
    }
    if (upper === '#FACC15' || upper === '#FDE047') {
      return rgbFn(0.72, 0.45, 0.02);
    }
  }
  const { r, g, b } = hexToRgb01(hex);
  return rgbFn(r, g, b);
}

export async function exportDocumentToPdfBytes(
  doc: BoardDocument,
  options: PdfExportOptions = {},
): Promise<Uint8Array> {
  const { PDFDocument: PdfDoc, StandardFonts, rgb } = await import('pdf-lib');
  const pdf = await PdfDoc.create();
  pdf.setTitle(doc.title || 'OpenNote Lesson');
  pdf.setCreator('OpenNote Smartboard');
  const font = await pdf.embedFont(StandardFonts.HelveticaBold);

  const W = options.pageWidth ?? 1920;
  const H = options.pageHeight ?? 1080;
  const printFriendly = Boolean(options.printFriendlyWhite);

  for (const boardPage of doc.pages) {
    const page = pdf.addPage([W, H]);

    // 1. Background fill
    const bgTheme: BackgroundTheme =
      printFriendly || boardPage.background === 'transparent'
        ? 'notebook-white'
        : boardPage.background;
    const bgRgb = hexToRgb01(THEME_COLORS[bgTheme] || '#FFFFFF');
    page.drawRectangle({
      x: 0,
      y: 0,
      width: W,
      height: H,
      color: rgb(bgRgb.r, bgRgb.g, bgRgb.b),
    });

    // 2. Exact 1:1 World-Space Notebook Rulings & Red Margin
    if (boardPage.pattern !== 'none' || boardPage.showMargin) {
      const dark = isDarkTheme(bgTheme);
      const bold = Boolean(boardPage.boldLines);
      const lineColor = dark ? rgb(0.28, 0.44, 0.36) : rgb(0.55, 0.72, 0.94);
      const dashColor = dark ? rgb(0.22, 0.36, 0.30) : rgb(0.72, 0.83, 0.96);
      const marginColor = dark ? rgb(0.95, 0.42, 0.48) : rgb(0.88, 0.24, 0.24);
      const axisColor = dark ? rgb(0.75, 0.82, 0.78) : rgb(0.18, 0.24, 0.34);

      const prims = computeNotebookPrimitives(
        boardPage.pattern,
        { x: 0, y: 0, width: W, height: H },
        Boolean(boardPage.showMargin),
      );
      const baseThick = bold ? 1.5 : 0.95;

      for (const seg of prims.solidLines) {
        page.drawLine({
          start: { x: seg.x1, y: H - seg.y1 },
          end: { x: seg.x2, y: H - seg.y2 },
          thickness: baseThick,
          color: lineColor,
        });
      }
      for (const seg of prims.dashedLines) {
        page.drawLine({
          start: { x: seg.x1, y: H - seg.y1 },
          end: { x: seg.x2, y: H - seg.y2 },
          thickness: baseThick * 0.85,
          color: dashColor,
          dashArray: [7, 5],
        });
      }
      for (const seg of prims.accentLines) {
        page.drawLine({
          start: { x: seg.x1, y: H - seg.y1 },
          end: { x: seg.x2, y: H - seg.y2 },
          thickness: baseThick * 1.15,
          color: marginColor,
        });
      }
      for (const seg of prims.axisLines) {
        page.drawLine({
          start: { x: seg.x1, y: H - seg.y1 },
          end: { x: seg.x2, y: H - seg.y2 },
          thickness: 2.2,
          color: axisColor,
        });
      }
      for (const d of prims.dots) {
        page.drawCircle({
          x: d.x,
          y: H - d.y,
          size: bold ? 2.2 : 1.6,
          color: lineColor,
        });
      }
      if (prims.marginLine) {
        page.drawLine({
          start: { x: prims.marginLine.x1, y: H - prims.marginLine.y1 },
          end: { x: prims.marginLine.x2, y: H - prims.marginLine.y2 },
          thickness: bold ? 2.2 : 1.6,
          color: marginColor,
        });
      }
    }

    // 3. Elements (PDF Y-axis goes bottom-up: yPdf = H - yCanvas)
    await renderPageElementsToPdf(pdf, page, boardPage, H, printFriendly, font, rgb);

    if (options.evaluationNotice) {
      page.drawText(options.evaluationNotice, {
        x: 24,
        y: 12,
        size: 9,
        font,
        color: isDarkTheme(bgTheme) ? rgb(0.75, 0.82, 0.78) : rgb(0.45, 0.5, 0.56),
        opacity: 0.78,
      });
    }
  }

  return pdf.save();
}

async function renderPageElementsToPdf(
  pdf: PDFDocument,
  page: PDFPage,
  boardPage: BoardPage,
  H: number,
  printFriendly: boolean,
  font: PDFFont,
  rgbFn: typeof import('pdf-lib').rgb,
): Promise<void> {
  for (const el of boardPage.elements) {
    if (el.type === 'image') {
      const parsed = resolveImageBytesFast(el.dataUrl);
      if (!parsed) continue;
      try {
        const embedded =
          parsed.mime.includes('jpeg') || parsed.mime.includes('jpg')
            ? await pdf.embedJpg(parsed.bytes)
            : await pdf.embedPng(parsed.bytes);
        page.drawImage(embedded, {
          x: el.x,
          y: H - el.y - el.height,
          width: el.width,
          height: el.height,
        });
      } catch {
        // Skip malformed image without failing whole export
      }
      continue;
    }

    if (el.type === 'stroke') {
      if (el.points.length === 0) continue;
      const color = resolveExportInkColor(rgbFn, el.color, printFriendly, boardPage.background);
      const opacity = el.tool === 'highlighter' ? 0.38 : el.opacity;
      if (el.points.length === 1) {
        const p = el.points[0];
        page.drawCircle({
          x: p.x,
          y: H - p.y,
          size: el.size * 0.5,
          color,
          opacity,
        });
      } else {
        for (let i = 0; i < el.points.length - 1; i++) {
          const a = el.points[i];
          const b = el.points[i + 1];
          page.drawLine({
            start: { x: a.x, y: H - a.y },
            end: { x: b.x, y: H - b.y },
            thickness: el.size,
            color,
            opacity,
          });
        }
      }
      continue;
    }

    if (el.type === 'shape') {
      const color = resolveExportInkColor(rgbFn, el.color, printFriendly, boardPage.background);
      const { x1, y1, x2, y2 } = el;
      if (el.shape === 'line' || el.shape === 'arrow') {
        page.drawLine({
          start: { x: x1, y: H - y1 },
          end: { x: x2, y: H - y2 },
          thickness: el.size,
          color,
        });
        if (el.shape === 'arrow') {
          const angle = Math.atan2(y2 - y1, x2 - x1);
          const head = Math.max(14, el.size * 4);
          const ax = x2 - head * Math.cos(angle - Math.PI / 6);
          const ay = y2 - head * Math.sin(angle - Math.PI / 6);
          const bx = x2 - head * Math.cos(angle + Math.PI / 6);
          const by = y2 - head * Math.sin(angle + Math.PI / 6);
          page.drawLine({
            start: { x: x2, y: H - y2 },
            end: { x: ax, y: H - ay },
            thickness: el.size,
            color,
          });
          page.drawLine({
            start: { x: x2, y: H - y2 },
            end: { x: bx, y: H - by },
            thickness: el.size,
            color,
          });
        }
      } else if (el.shape === 'rect') {
        const rx = Math.min(x1, x2);
        const rw = Math.abs(x2 - x1);
        const rh = Math.abs(y2 - y1);
        const ryTop = Math.min(y1, y2);
        page.drawRectangle({
          x: rx,
          y: H - ryTop - rh,
          width: rw,
          height: rh,
          borderColor: color,
          borderWidth: el.size,
        });
      } else if (el.shape === 'ellipse') {
        page.drawEllipse({
          x: (x1 + x2) * 0.5,
          y: H - (y1 + y2) * 0.5,
          xScale: Math.abs(x2 - x1) * 0.5,
          yScale: Math.abs(y2 - y1) * 0.5,
          borderColor: color,
          borderWidth: el.size,
        });
      } else if (el.shape === 'triangle') {
        const topX = (x1 + x2) * 0.5;
        const topY = Math.min(y1, y2);
        const botY = Math.max(y1, y2);
        const leftX = Math.min(x1, x2);
        const rightX = Math.max(x1, x2);
        page.drawLine({
          start: { x: topX, y: H - topY },
          end: { x: rightX, y: H - botY },
          thickness: el.size,
          color,
        });
        page.drawLine({
          start: { x: rightX, y: H - botY },
          end: { x: leftX, y: H - botY },
          thickness: el.size,
          color,
        });
        page.drawLine({
          start: { x: leftX, y: H - botY },
          end: { x: topX, y: H - topY },
          thickness: el.size,
          color,
        });
      }
      continue;
    }

    if (el.type === 'text') {
      const color = resolveExportInkColor(rgbFn, el.color, printFriendly, boardPage.background);
      const safeLines = el.text.split('\n');
      safeLines.forEach((line, idx) => {
        try {
          page.drawText(line, {
            x: el.x,
            y: H - (el.y + idx * el.fontSize * 1.25),
            size: el.fontSize,
            font,
            color,
          });
        } catch {
          const ascii = line.replace(/[^\x20-\x7E]/g, '?');
          page.drawText(ascii, {
            x: el.x,
            y: H - (el.y + idx * el.fontSize * 1.25),
            size: el.fontSize,
            font,
            color,
          });
        }
      });
    }
  }
}

export function parsePdfPageRange(rangeInput: string, totalPages: number, maxLimit = 80): number[] {
  if (totalPages <= 0) return [];
  const trimmed = rangeInput.trim().toLowerCase();
  if (!trimmed || trimmed === 'all' || trimmed === '*') {
    const cap = Math.min(totalPages, maxLimit);
    return Array.from({ length: cap }, (_, i) => i + 1);
  }

  const picked = new Set<number>();
  for (const part of trimmed.split(/[,;]+/)) {
    const tok = part.trim();
    if (!tok) continue;
    const dash = tok.match(/^(\d+)\s*[-–]\s*(\d+)$/);
    if (dash) {
      let a = parseInt(dash[1], 10);
      let b = parseInt(dash[2], 10);
      if (a > b) [a, b] = [b, a];
      const start = Math.max(1, a);
      const end = Math.min(totalPages, b);
      for (let p = start; p <= end && picked.size < maxLimit; p++) {
        picked.add(p);
      }
    } else if (/^\d+$/.test(tok)) {
      const p = parseInt(tok, 10);
      if (p >= 1 && p <= totalPages && picked.size < maxLimit) {
        picked.add(p);
      }
    }
  }

  if (picked.size === 0) {
    const cap = Math.min(totalPages, maxLimit);
    return Array.from({ length: cap }, (_, i) => i + 1);
  }
  return [...picked].sort((a, b) => a - b);
}

export async function getPdfPageCount(pdfBytes: ArrayBuffer): Promise<number> {
  const pdfjs = await import('pdfjs-dist');
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/build/pdf.worker.min.mjs',
      import.meta.url,
    ).toString();
  }
  // Pass a copy of bytes so ArrayBuffer is never detached for subsequent import!
  const copy = pdfBytes.slice(0);
  const doc = await pdfjs.getDocument({ data: copy }).promise;
  return doc.numPages;
}

export async function importPdfPagesAsImages(
  pdfBytes: ArrayBuffer,
  canvasWidth = 1920,
  canvasHeight = 1080,
  maxPages = 40,
  specificPages?: number[],
): Promise<ImageElement[]> {
  const pdfjs = await import('pdfjs-dist');
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/build/pdf.worker.min.mjs',
      import.meta.url,
    ).toString();
  }

  const loadingTask = pdfjs.getDocument({ data: pdfBytes.slice(0) });
  const pdfDoc = await loadingTask.promise;
  const pageList =
    specificPages && specificPages.length > 0
      ? specificPages.filter((p) => p >= 1 && p <= pdfDoc.numPages).slice(0, maxPages)
      : Array.from({ length: Math.min(pdfDoc.numPages, maxPages) }, (_, i) => i + 1);
  const elements: ImageElement[] = [];

  for (const pageNum of pageList) {
    const page = await pdfDoc.getPage(pageNum);
    const baseVp = page.getViewport({ scale: 1 });
    const fitScale = Math.min(
      (canvasWidth * 0.88) / baseVp.width,
      (canvasHeight * 0.84) / baseVp.height,
    );
    const renderVp = page.getViewport({ scale: Math.max(1.2, fitScale * 1.5) });

    const offscreen = document.createElement('canvas');
    offscreen.width = Math.round(renderVp.width);
    offscreen.height = Math.round(renderVp.height);
    const ctx = offscreen.getContext('2d');
    if (!ctx) continue;

    await page.render({ canvasContext: ctx, viewport: renderVp }).promise;
    const dispW = Math.round(baseVp.width * fitScale);
    const dispH = Math.round(baseVp.height * fitScale);

    elements.push({
      id: createId('pdf-slide'),
      type: 'image',
      x: Math.round((canvasWidth - dispW) * 0.5),
      y: Math.round((canvasHeight - dispH) * 0.46),
      width: dispW,
      height: dispH,
      dataUrl: registerBinaryImageAsset(offscreen.toDataURL('image/jpeg', 0.86)),
      locked: true,
    });
  }

  return elements;
}
