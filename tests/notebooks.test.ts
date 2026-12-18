import { describe, expect, it } from 'vitest';
import {
  buildPrimaryTemplateSvg,
  computeNotebookPrimitives,
  NOTEBOOK_PRESETS,
} from '../src/engine/notebooks';
import { exportDocumentToPdfBytes } from '../src/pdf/pdfService';
import { BoardStore } from '../src/engine/store';

describe('Primary School Notebook Rulings (World-Space 1:1)', () => {
  it('generates 65-degree slanted guide lines, writing bands, and red margin for Caiet Tip I', () => {
    const prims = computeNotebookPrimitives(
      'primary-slanted',
      { x: 0, y: 0, width: 1920, height: 1080 },
      true,
    );
    expect(prims.solidLines.length).toBeGreaterThan(15); // main writing band + 65° slant lines
    expect(prims.dashedLines.length).toBeGreaterThan(6); // ascender/descender helper lines
    expect(prims.marginLine).not.toBeNull();
    expect(prims.marginLine?.x1).toBe(128);

    // Verify 65-degree slant angle (~cot(65°) = 0.4663 horizontal shift per vertical unit)
    const slanted = prims.slantLines[0];
    expect(slanted).toBeDefined();
    if (slanted) {
      const dx = Math.abs(slanted.x1 - slanted.x2);
      const dy = Math.abs(slanted.y2 - slanted.y1);
      expect(dx / dy).toBeCloseTo(Math.cos((65 * Math.PI) / 180) / Math.sin((65 * Math.PI) / 180), 2);
    }
  });

  it('generates large 80px math squares for 1st grade vs 44px standard math grid', () => {
    const large = computeNotebookPrimitives(
      'grid-large',
      { x: 0, y: 0, width: 800, height: 800 },
      true,
    );
    const std = computeNotebookPrimitives(
      'grid',
      { x: 0, y: 0, width: 800, height: 800 },
      false,
    );
    // Large grid has fewer, bigger cells than standard grid in the same 800x800 region
    expect(large.solidLines.length).toBeLessThan(std.solidLines.length);
    expect(large.marginLine).not.toBeNull();
    expect(std.marginLine).toBeNull();
  });

  it('generates 5-line musical staves in groups of 5', () => {
    const staff = computeNotebookPrimitives(
      'music-staff',
      { x: 0, y: 0, width: 1920, height: 1080 },
      false,
    );
    expect(staff.solidLines.length % 5).toBe(0);
    expect(staff.solidLines.length).toBeGreaterThanOrEqual(15);
  });

  it('builds crisp SVG markup for all 7 primary school worksheet templates', () => {
    const ids = [
      'number-line-10',
      'number-line-20',
      'number-house',
      'analog-clock',
      'columns-2',
      'columns-3',
      'venn-2',
    ] as const;

    for (const id of ids) {
      const darkSvg = buildPrimaryTemplateSvg(id, true);
      const lightSvg = buildPrimaryTemplateSvg(id, false);
      expect(darkSvg.svg).toContain('<svg');
      expect(lightSvg.svg).toContain('<svg');
      expect(darkSvg.width).toBeGreaterThan(200);
      expect(darkSvg.height).toBeGreaterThan(100);
    }
  });

  it('exports Caiet Tip I slanted ruling and red margin directly into Classroom PDF', async () => {
    expect(NOTEBOOK_PRESETS.length).toBeGreaterThanOrEqual(8);
    const store = new BoardStore();
    store.setBackground('notebook-white', 'primary-slanted');
    store.setNotebookOptions(true, true);

    const pdfBytes = await exportDocumentToPdfBytes(store.doc, { printFriendlyWhite: false });
    expect(new TextDecoder().decode(pdfBytes.slice(0, 5))).toBe('%PDF-');
    expect(pdfBytes.byteLength).toBeGreaterThan(1200);
  });

  it('generates dense 60-degree slanted handwriting grid, equal bands, margin, and valid PDF export', async () => {
    const prims = computeNotebookPrimitives(
      'primary-slanted-60',
      { x: 0, y: 0, width: 1920, height: 1080 },
      true,
    );
    expect(prims.slantLines.length).toBeGreaterThanOrEqual(40);
    expect(prims.dashedLines.length).toBeGreaterThanOrEqual(7);
    expect(prims.solidLines.length - prims.slantLines.length).toBeGreaterThanOrEqual(14);
    expect(prims.marginLine?.x1).toBe(128);

    const slanted = prims.slantLines[0];
    expect(slanted).toBeDefined();
    if (slanted) {
      const dx = Math.abs(slanted.x1 - slanted.x2);
      const dy = Math.abs(slanted.y2 - slanted.y1);
      expect(dx / dy).toBeCloseTo(Math.cos((60 * Math.PI) / 180) / Math.sin((60 * Math.PI) / 180), 2);
    }

    const store = new BoardStore();
    store.setBackground('notebook-white', 'primary-slanted-60');
    store.setNotebookOptions(true, false);
    const pdfBytes = await exportDocumentToPdfBytes(store.doc, { printFriendlyWhite: false });
    expect(new TextDecoder().decode(pdfBytes.slice(0, 5))).toBe('%PDF-');
    expect(pdfBytes.byteLength).toBeGreaterThan(1200);
  });
});
