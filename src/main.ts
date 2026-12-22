import './styles/main.css';
import { EphemeralClassroomSession } from './classroom/session';
import {
  eraseElementsAtPoint,
  eraseElementsPartialAtPoint,
  getElementBounds,
  hitTestElementsInRect,
  normalizeRect,
  translateElements,
} from './engine/geometry';
import {
  classifyPointerGesture,
  computeTwoFingerTransform,
  screenToWorld,
} from './engine/gestures';
import {
  THEME_COLORS,
  drawElement,
  drawWetInkIncremental,
  getEffectiveCanvasDpr,
  isDarkTheme,
  renderBoardPage,
  stampElementOnBoard,
} from './engine/renderer';
import {
  createPrimaryTemplateElement,
  getPatternPreviewSvg,
} from './engine/notebooks';
import { recognizeHeldShape } from './engine/shapeSnap';
import { BoardStore, createId } from './engine/store';
import {
  clampPointToSplitZone,
  getSplitZoneIndex,
  measureAngleDegrees,
  snapPointToRulerEdge,
  type SplitCount,
  type StudentZoneConfig,
} from './engine/tools';
import type {
  ActiveTool,
  BackgroundTheme,
  BoardElement,
  GridPattern,
  LanguageCode,
  PrimaryTemplateId,
  RectBounds,
  ShapeElement,
  ShapeKind,
  StrokeElement,
  ViewportTransform,
} from './engine/types';
import { t } from './i18n/translations';
import {
  exportDocumentToPdfBytes,
  getPdfPageCount,
  importPdfPagesAsImages,
  parsePdfPageRange,
} from './pdf/pdfService';
import {
  isTauriRuntime,
  loadCrashSafeAutosave,
  registerBinaryImageAsset,
  saveCrashSafeAutosave,
  serializePortableDocument,
  triggerBrowserDownload,
} from './storage/autosave';
import { openClassroomModal } from './ui/classroomModal';
import { openTeacherGuideModal, type GuideQuickAction } from './ui/guideModal';
import {
  DEFAULT_LICENSE_SERVER_URL,
  evaluateLicenseState,
  PDF_EVAL_FOOTER_TEXT,
  shouldRunOnlineHeartbeat,
  verifyLicenseKey,
  type DeploymentContext,
  type LicenseEvaluationState,
  type OnlineLicenseCheckResult,
} from './licensing/license';
import { isNewerSemver } from './updater/version';
import {
  buildCompassStroke,
  drawClassroomInstruments,
  mountClassroomTimerWidget,
  mountRandomStudentWidget,
  type ActiveInstruments,
} from './ui/classroomWidgets';
import { ICONS } from './ui/icons';

const CHALK_PALETTE = [
  '#FFFFFF',
  '#FACC15',
  '#38BDF8',
  '#FB7185',
  '#4ADE80',
  '#1D4ED8',
  '#1E293B',
];
const PEN_SIZES = [3, 5, 9, 14];

type PopoverKind = 'menu' | 'pen' | 'eraser' | 'shapes' | 'notebook' | 'tools' | 'pages' | null;
type OverlayMode = 'board' | 'cursor' | 'pen' | 'eraser' | 'crop';

interface DelegatedInkTrailPresenter {
  updateInkTrailStartPoint(
    event: PointerEvent,
    style: { color: string; diameter: number },
  ): void;
}

interface ActivePointerState {
  pointerId: number;
  clientX: number;
  clientY: number;
  mode:
    | 'ink'
    | 'palm-erase'
    | 'eraser'
    | 'shape'
    | 'lasso-box'
    | 'lasso-move'
    | 'touch-pan'
    | 'crop-box'
    | 'ruler-move'
    | 'ruler-rotate'
    | 'protractor-move'
    | 'protractor-ray'
    | 'compass-pivot'
    | 'compass-draw'
    | 'spotlight-move'
    | 'curtain-drag';
  zoneIndex?: number;
  eraserRadius?: number;
  wetCursor?: number;
  stroke?: StrokeElement;
  shape?: ShapeElement;
  snappedFromHold?: boolean;
  holdSnapTimer?: ReturnType<typeof setTimeout>;
  holdAnchorX?: number;
  holdAnchorY?: number;
  compassStartRad?: number;
  compassLastRad?: number;
  offsetX?: number;
  offsetY?: number;
  startWorldX: number;
  startWorldY: number;
  lastWorldX: number;
  lastWorldY: number;
}

class OpenNoteApp {
  private store = new BoardStore();
  private classroomSession = new EphemeralClassroomSession();
  private lang: LanguageCode =
    (localStorage.getItem('opennote_lang') as LanguageCode) ||
    (localStorage.getItem('opennode_lang') as LanguageCode) ||
    'ro';
  private dockSwapped =
    (localStorage.getItem('opennote_swapped') ?? localStorage.getItem('opennode_swapped')) === '1';

  private overlayMode: OverlayMode = 'board';
  private overlayElements: BoardElement[] = [];
  private overlayPenColor = '#EF4444';
  private overlayCapturedSlides = 0;
  private dockBounds: RectBounds | null = null;
  private cropScreenRect: RectBounds | null = null;
  private pendingUpdate: {
    version: string;
    downloadUrl: string;
    sha256Url: string | null;
    staged: boolean;
  } | null = null;
  private updateDismissed = false;
  private autoUpdateDisabled = false;
  private defaultTheme: BackgroundTheme = 'chalk-green';
  private confirmingNewLesson = false;
  private editingLicenseInline = false;
  private licenseErrorMsg = '';
  private policyLicenseKey: string | null = null;
  private policyLicenseServerUrl: string | null = null;
  private onlineLicenseStatus: OnlineLicenseCheckResult | null = null;
  private deploymentContext: DeploymentContext = {
    domainName: null,
    hasFleetPolicy: false,
    firstSeenEpochMs: Date.now(),
  };
  private licenseState: LicenseEvaluationState = {
    kind: 'personal-free',
    payload: null,
    domainName: null,
    hasFleetPolicy: false,
    evalDaysRemaining: 40,
    isEnterpriseUnlocked: false,
    showPdfEvalFooter: false,
  };
  private lastInteractionAt = Date.now();
  private partialEraser = true;
  private palmEraseEnabled = localStorage.getItem('opennote_palm_erase') !== '0';

  private splitCount: SplitCount = 1;
  private studentZones: StudentZoneConfig[] = [
    { color: '#FFFFFF', tool: 'pen' },
    { color: '#FACC15', tool: 'pen' },
    { color: '#38BDF8', tool: 'pen' },
  ];

  private instruments: ActiveInstruments = {
    ruler: null,
    protractor: null,
    compass: null,
    spotlight: null,
    curtainY: null,
  };

  private tool: ActiveTool = 'pen';
  private penColor = '#FFFFFF';
  private penSize = 4;
  private highlighterColor = '#FACC15';
  private eraserRadius = 28;
  private shapeKind: ShapeKind = 'line';
  private popover: PopoverKind = null;

  private viewport: ViewportTransform = { panX: 0, panY: 0, scale: 1 };
  private selectedIds = new Set<string>();
  private lassoRect: RectBounds | null = null;
  private activeEraserIndicator: { x: number; y: number; r: number } | null = null;
  private pointers = new Map<number, ActivePointerState>();
  private twoFingerPrev: { a: { x: number; y: number }; b: { x: number; y: number } } | null = null;

  private rootEl!: HTMLElement;
  private boardCanvas!: HTMLCanvasElement;
  private wetCanvas!: HTMLCanvasElement;
  private liveCanvas!: HTMLCanvasElement;
  private boardCtx!: CanvasRenderingContext2D;
  private wetCtx!: CanvasRenderingContext2D;
  private liveCtx!: CanvasRenderingContext2D;
  private wetDirtyScreenRect: RectBounds | null = null;
  private skipNextFullBoardRender = false;
  private inkPresenter: DelegatedInkTrailPresenter | null = null;
  private uiLayer!: HTMLElement;
  private popoverEl: HTMLElement | null = null;
  private autosaveTimer: ReturnType<typeof setTimeout> | null = null;
  private boardRafPending = false;
  private liveRafPending = false;

  async mount(target: HTMLElement): Promise<void> {
    await this.applyFleetPolicyIfPresent();
    const recovered = await loadCrashSafeAutosave();
    if (recovered && recovered.pages.length > 0) {
      this.store = new BoardStore(recovered);
    }

    target.innerHTML = `
      <div class="board-root">
        <canvas class="board-canvas"></canvas>
        <canvas class="wet-canvas"></canvas>
        <canvas class="live-canvas"></canvas>
        <div class="ui-shell"></div>
      </div>
    `;

    this.rootEl = target.querySelector('.board-root')!;
    this.boardCanvas = target.querySelector('.board-canvas')!;
    this.wetCanvas = target.querySelector('.wet-canvas')!;
    this.liveCanvas = target.querySelector('.live-canvas')!;
    this.uiLayer = target.querySelector('.ui-shell')!;

    this.boardCtx = this.boardCanvas.getContext('2d')!;
    this.wetCtx =
      (this.wetCanvas.getContext('2d', {
        alpha: true,
        desynchronized: true,
      }) as CanvasRenderingContext2D | null) || this.wetCanvas.getContext('2d')!;
    this.liveCtx =
      (this.liveCanvas.getContext('2d', {
        alpha: true,
        desynchronized: true,
      }) as CanvasRenderingContext2D | null) || this.liveCanvas.getContext('2d')!;

    const navInk = (
      navigator as Navigator & {
        ink?: {
          requestPresenter?: (p?: {
            presentationArea?: Element | null;
          }) => Promise<DelegatedInkTrailPresenter>;
        };
      }
    ).ink;
    if (navInk?.requestPresenter) {
      navInk
        .requestPresenter({ presentationArea: this.boardCanvas })
        .then((p) => {
          this.inkPresenter = p;
        })
        .catch(() => {
          this.inkPresenter = null;
        });
    }

    this.resizeCanvases();
    window.addEventListener('resize', () => this.resizeCanvases());
    window.addEventListener('pagehide', () => this.classroomSession.logout());
    window.addEventListener('keydown', (e) => this.handleKeyDown(e));

    await this.bindTauriOverlayEvents();
    this.bindCanvasPointers();

    this.store.subscribe(() => {
      if (this.skipNextFullBoardRender) {
        this.skipNextFullBoardRender = false;
      } else {
        this.scheduleBoardRender();
        this.scheduleLiveRender();
      }
      this.syncDockQuickState();
      this.scheduleAutosave();
    });

    this.renderBoard();
    this.renderLiveLayer();
    this.renderUiShell();

    if (!this.autoUpdateDisabled) {
      setTimeout(() => void this.checkForUpdates(false), 5000);
      setInterval(() => void this.tryIdleAutoUpdate(), 60_000);
    }
    setTimeout(() => void this.syncOnlineLicenseIfConfigured(), 10_000);
  }

  private async refreshLicenseState(): Promise<void> {
    const activeKey =
      this.policyLicenseKey?.trim() || localStorage.getItem('opennote_license_key')?.trim() || null;
    this.licenseState = await evaluateLicenseState({
      licenseKey: activeKey,
      context: this.deploymentContext,
      onlineStatus: this.onlineLicenseStatus,
    });
  }

  private async syncOnlineLicenseIfConfigured(): Promise<void> {
    if (!isTauriRuntime()) return;
    const serverUrl = this.policyLicenseServerUrl || DEFAULT_LICENSE_SERVER_URL;
    if (!shouldRunOnlineHeartbeat(this.licenseState, serverUrl)) return;
    const token =
      this.policyLicenseKey?.trim() || localStorage.getItem('opennote_license_key')?.trim() || '';
    if (!token) return;
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      this.onlineLicenseStatus = await invoke<OnlineLicenseCheckResult>('check_license_online', {
        serverUrl,
        token,
      });
      await this.refreshLicenseState();
      if (this.popover === 'menu') this.renderPopover();
    } catch {
      // Non-blocking background check; classroom never interrupted
    }
  }

  private async applyFleetPolicyIfPresent(): Promise<void> {
    if (!isTauriRuntime()) {
      const storedStart = Number(localStorage.getItem('opennote_eval_start') || '0');
      const firstSeen = storedStart > 0 ? storedStart : Date.now();
      if (!storedStart) localStorage.setItem('opennote_eval_start', String(firstSeen));
      this.deploymentContext = {
        domainName: null,
        hasFleetPolicy: false,
        firstSeenEpochMs: firstSeen,
      };
      await this.refreshLicenseState();
      return;
    }
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const [policy, ctx] = await Promise.all([
        invoke<{
          defaultLang?: string;
          organizationName?: string;
          licenseKey?: string;
          licenseServerUrl?: string;
          defaultTheme?: string;
          disableAutoUpdate?: boolean;
          disablePalmErase?: boolean;
        } | null>('load_fleet_policy').catch(() => null),
        invoke<DeploymentContext>('get_deployment_context').catch(() => ({
          domainName: null,
          hasFleetPolicy: false,
          firstSeenEpochMs: Date.now(),
        })),
      ]);

      this.deploymentContext = ctx;
      this.policyLicenseKey = policy?.licenseKey?.trim() || null;
      this.policyLicenseServerUrl = policy?.licenseServerUrl?.trim() || null;
      await this.refreshLicenseState();

      if (!policy) return;

      if (
        policy.defaultLang &&
        ['ro', 'ru', 'en', 'tr'].includes(policy.defaultLang) &&
        !localStorage.getItem('opennote_lang')
      ) {
        this.lang = policy.defaultLang as LanguageCode;
        localStorage.setItem('opennote_lang', this.lang);
      }
      if (policy.defaultTheme) {
        const th = policy.defaultTheme as BackgroundTheme;
        if (['chalk-green', 'chalk-dark', 'notebook-white', 'paper-warm', 'white'].includes(th)) {
          this.defaultTheme = th;
          this.store.setBackground(th);
          if (!isDarkTheme(th)) this.penColor = '#1D4ED8';
        }
      }
      if (policy.disableAutoUpdate && this.licenseState.isEnterpriseUnlocked) {
        this.autoUpdateDisabled = true;
      }
      if (policy.disablePalmErase && localStorage.getItem('opennote_palm_erase') === null) {
        this.palmEraseEnabled = false;
      }
    } catch {
      // Optional IT fleet policy absent or unreadable
    }
  }

  private scheduleBoardRender(): void {
    if (this.boardRafPending) return;
    this.boardRafPending = true;
    requestAnimationFrame(() => {
      this.boardRafPending = false;
      this.renderBoard();
    });
  }

  private scheduleLiveRender(): void {
    if (this.liveRafPending) return;
    this.liveRafPending = true;
    requestAnimationFrame(() => {
      this.liveRafPending = false;
      this.renderLiveLayer();
    });
  }

  private syncDockQuickState(): void {
    if (this.overlayMode !== 'board') return;
    const pIdx = this.store.doc.activePageIndex + 1;
    const pTotal = this.store.doc.pages.length;

    const undoBtn = this.uiLayer.querySelector<HTMLButtonElement>('[data-nav="undo"]');
    if (undoBtn) undoBtn.disabled = !this.store.canUndo;

    const redoBtn = this.uiLayer.querySelector<HTMLButtonElement>('[data-nav="redo"]');
    if (redoBtn) redoBtn.disabled = !this.store.canRedo;

    const prevBtn = this.uiLayer.querySelector<HTMLButtonElement>('[data-nav="prev-page"]');
    if (prevBtn) prevBtn.disabled = pIdx <= 1;

    const nextBtn = this.uiLayer.querySelector<HTMLButtonElement>('[data-nav="next-page"]');
    if (nextBtn) nextBtn.disabled = pIdx >= pTotal;

    const pageSpan = this.uiLayer.querySelector<HTMLElement>('.page-counter-btn span');
    if (pageSpan) pageSpan.textContent = `${pIdx} / ${pTotal}`;

    const nbBtn = this.uiLayer.querySelector<HTMLButtonElement>('[data-nav="notebook"]');
    if (nbBtn) {
      nbBtn.classList.toggle(
        'active',
        this.popover === 'notebook' || this.store.activePage.pattern !== 'none',
      );
    }
  }

  private isInsideDockBounds(sx: number, sy: number): boolean {
    if (!this.dockBounds || this.overlayMode === 'board') return false;
    const pad = 4;
    return (
      sx >= this.dockBounds.x - pad &&
      sx <= this.dockBounds.x + this.dockBounds.width + pad &&
      sy >= this.dockBounds.y - pad &&
      sy <= this.dockBounds.y + this.dockBounds.height + pad
    );
  }

  private async bindTauriOverlayEvents(): Promise<void> {
    if (!isTauriRuntime()) return;
    const { listen } = await import('@tauri-apps/api/event');
    await listen<{ mode: OverlayMode }>('overlay-mode-changed', (ev) => {
      this.overlayMode = ev.payload.mode;
      this.cropScreenRect = null;
      if (this.overlayMode !== 'board') {
        this.viewport = { panX: 0, panY: 0, scale: 1 };
      }
      this.renderBoard();
      this.renderLiveLayer();
      this.renderUiShell();
    });
    await listen('clear-overlay-ink', () => {
      this.overlayElements = [];
      this.renderBoard();
    });
    await listen<{ color: string }>('overlay-color-changed', (ev) => {
      this.overlayPenColor = ev.payload.color;
    });
    await listen<RectBounds>('dock-bounds-changed', (ev) => {
      this.dockBounds = ev.payload;
    });
    await listen('request-capture-overlay-page', () => {
      void this.captureOverlayPageToDeck(true);
    });
    await listen('request-export-overlay-pdf', () => {
      void this.exportOverlayDeckPdf();
    });
    await listen('request-quit-app', () => {
      void this.quitApplicationGracefully();
    });
  }

  private async quitApplicationGracefully(): Promise<void> {
    if (this.autosaveTimer) {
      clearTimeout(this.autosaveTimer);
      this.autosaveTimer = null;
    }
    this.classroomSession.logout();
    try {
      await saveCrashSafeAutosave(this.store.doc);
    } catch {
      // Best-effort flush before exit
    }
    if (isTauriRuntime()) {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('quit_application');
    } else {
      window.close();
    }
  }

  private async startNewLesson(): Promise<void> {
    if (this.autosaveTimer) {
      clearTimeout(this.autosaveTimer);
      this.autosaveTimer = null;
    }
    this.classroomSession.logout();
    this.overlayElements = [];
    this.overlayCapturedSlides = 0;
    this.splitCount = 1;
    this.selectedIds.clear();
    this.lassoRect = null;
    this.viewport = { panX: 0, panY: 0, scale: 1 };
    this.instruments = {
      ruler: null,
      protractor: null,
      compass: null,
      spotlight: null,
      curtainY: null,
    };
    this.rootEl.querySelectorAll('.floating-widget').forEach((w) => w.remove());
    this.store.resetNewLesson(this.defaultTheme);
    this.penColor = isDarkTheme(this.defaultTheme) ? '#FFFFFF' : '#1D4ED8';
    this.tool = 'pen';
    this.closePopover();
    this.renderBoard();
    this.renderLiveLayer();
    this.renderUiShell();

    if (isTauriRuntime()) {
      const { emit } = await import('@tauri-apps/api/event');
      await emit('overlay-deck-count', { count: 0 });
    }
    await saveCrashSafeAutosave(this.store.doc);
    this.showToast(`✓ ${t(this.lang, 'newLessonDone')}`);
  }

  private scheduleAutosave(): void {
    if (this.autosaveTimer) clearTimeout(this.autosaveTimer);
    this.autosaveTimer = setTimeout(() => {
      // Never serialize JSON while a finger/stylus is actively touching the canvas!
      if (this.pointers.size > 0) {
        this.scheduleAutosave();
        return;
      }
      void saveCrashSafeAutosave(this.store.doc);
    }, 2200);
  }

  private resizeCanvases(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = getEffectiveCanvasDpr(w);
    for (const c of [this.boardCanvas, this.wetCanvas, this.liveCanvas]) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    this.wetDirtyScreenRect = null;
    this.rebuildWetCanvasFromActiveStrokes();
    this.renderBoard();
    this.renderLiveLayer();
  }

  private syncRootWindowOpacity(): void {
    const bg =
      this.overlayMode === 'board'
        ? THEME_COLORS[this.store.activePage.background] || '#1B3B2B'
        : 'transparent';
    this.rootEl.style.background = bg;
    document.documentElement.style.background = bg;
    document.body.style.background = bg;
  }

  private expandWetDirtyRect(sx: number, sy: number, radiusScreen: number): void {
    const pad = Math.max(8, radiusScreen + 8);
    const minX = sx - pad;
    const minY = sy - pad;
    const maxX = sx + pad;
    const maxY = sy + pad;
    if (!this.wetDirtyScreenRect) {
      this.wetDirtyScreenRect = {
        x: minX,
        y: minY,
        width: maxX - minX,
        height: maxY - minY,
      };
    } else {
      const r = this.wetDirtyScreenRect;
      const nx = Math.min(r.x, minX);
      const ny = Math.min(r.y, minY);
      const mx = Math.max(r.x + r.width, maxX);
      const my = Math.max(r.y + r.height, maxY);
      this.wetDirtyScreenRect = {
        x: nx,
        y: ny,
        width: mx - nx,
        height: my - ny,
      };
    }
  }

  private useHighlighterLayerOpacity(): boolean {
    let hasInk = false;
    for (const p of this.pointers.values()) {
      if (p.mode === 'ink' && p.stroke) {
        hasInk = true;
        if (p.stroke.tool !== 'highlighter') return false;
      }
    }
    return hasInk;
  }

  private rebuildWetCanvasFromActiveStrokes(): void {
    const w = window.innerWidth;
    const dpr = getEffectiveCanvasDpr(w);

    this.wetCtx.setTransform(1, 0, 0, 1, 0, 0);
    if (this.wetDirtyScreenRect) {
      const r = this.wetDirtyScreenRect;
      const rx = Math.max(0, Math.floor(r.x * dpr) - 2);
      const ry = Math.max(0, Math.floor(r.y * dpr) - 2);
      const rw = Math.min(this.wetCanvas.width - rx, Math.ceil(r.width * dpr) + 4);
      const rh = Math.min(this.wetCanvas.height - ry, Math.ceil(r.height * dpr) + 4);
      if (rw > 0 && rh > 0) {
        this.wetCtx.clearRect(rx, ry, rw, rh);
      }
      this.wetDirtyScreenRect = null;
    }

    const useLayerOp = this.useHighlighterLayerOpacity();
    this.wetCanvas.style.opacity = useLayerOp ? '0.36' : '1';

    for (const p of this.pointers.values()) {
      if (p.mode === 'ink' && p.stroke && p.stroke.points.length > 0) {
        p.wetCursor = drawWetInkIncremental(
          this.wetCtx,
          dpr,
          this.viewport,
          p.stroke,
          0,
          useLayerOp,
        );
        const wb = getElementBounds(p.stroke);
        const sx1 = wb.x * this.viewport.scale + this.viewport.panX;
        const sy1 = wb.y * this.viewport.scale + this.viewport.panY;
        const sx2 = (wb.x + wb.width) * this.viewport.scale + this.viewport.panX;
        const sy2 = (wb.y + wb.height) * this.viewport.scale + this.viewport.panY;
        const pad = p.stroke.size * this.viewport.scale + 8;
        this.expandWetDirtyRect(sx1, sy1, pad);
        this.expandWetDirtyRect(sx2, sy2, pad);
      }
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    this.lastInteractionAt = Date.now();
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) this.store.redo();
      else this.store.undo();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      this.store.redo();
    } else if (e.key === 'Escape') {
      if (this.overlayMode === 'crop') {
        this.cropScreenRect = null;
        void this.setOverlayMode('board');
        return;
      }
      this.closePopover();
      this.selectedIds.clear();
      this.instruments.spotlight = null;
      this.instruments.curtainY = null;
      this.renderBoard();
      this.renderLiveLayer();
    }
  }

  private tryInterceptInstrumentPointer(
    pointerId: number,
    sx: number,
    sy: number,
  ): boolean {
    // 1. Curtain handle
    if (this.instruments.curtainY !== null) {
      if (Math.abs(sy - this.instruments.curtainY) <= 24) {
        this.pointers.set(pointerId, {
          pointerId,
          clientX: sx,
          clientY: sy,
          mode: 'curtain-drag',
          startWorldX: sx,
          startWorldY: sy,
          lastWorldX: sx,
          lastWorldY: sy,
        });
        return true;
      }
    }

    // 2. Spotlight ring
    if (this.instruments.spotlight) {
      const sp = this.instruments.spotlight;
      const dist = Math.hypot(sx - sp.x, sy - sp.y);
      if (Math.abs(dist - sp.r) <= 32 || dist < sp.r * 0.45) {
        this.pointers.set(pointerId, {
          pointerId,
          clientX: sx,
          clientY: sy,
          mode: 'spotlight-move',
          offsetX: sx - sp.x,
          offsetY: sy - sp.y,
          startWorldX: sx,
          startWorldY: sy,
          lastWorldX: sx,
          lastWorldY: sy,
        });
        return true;
      }
    }

    // 3. Magnetic Ruler handles & body
    if (this.instruments.ruler) {
      const r = this.instruments.ruler;
      const dx = sx - r.x;
      const dy = sy - r.y;
      const cos = Math.cos(-r.angleRad);
      const sin = Math.sin(-r.angleRad);
      const lx = dx * cos - dy * sin;
      const ly = dx * sin + dy * cos;
      const hw = r.length * 0.5;
      const hh = r.thickness * 0.5;

      // Close circle (-hw + 20, 0)
      if (Math.hypot(lx - (-hw + 20), ly) <= 18) {
        this.instruments.ruler = null;
        this.renderLiveLayer();
        return true;
      }
      // Rotate handle (+hw - 20, 0)
      if (Math.hypot(lx - (hw - 20), ly) <= 20) {
        this.pointers.set(pointerId, {
          pointerId,
          clientX: sx,
          clientY: sy,
          mode: 'ruler-rotate',
          startWorldX: sx,
          startWorldY: sy,
          lastWorldX: sx,
          lastWorldY: sy,
        });
        return true;
      }
      // Body interior (leave outer 10px edge free for magnetic pen drawing!)
      if (Math.abs(lx) <= hw - 8 && Math.abs(ly) <= hh - 10) {
        this.pointers.set(pointerId, {
          pointerId,
          clientX: sx,
          clientY: sy,
          mode: 'ruler-move',
          offsetX: sx - r.x,
          offsetY: sy - r.y,
          startWorldX: sx,
          startWorldY: sy,
          lastWorldX: sx,
          lastWorldY: sy,
        });
        return true;
      }
    }

    // 4. Protractor handles & body
    if (this.instruments.protractor) {
      const pr = this.instruments.protractor;
      const rayRad = (pr.rayAngleDeg * Math.PI) / 180;
      const rx = pr.x + Math.cos(rayRad) * (pr.radius + 14);
      const ry = pr.y - Math.sin(rayRad) * (pr.radius + 14);
      if (Math.hypot(sx - rx, sy - ry) <= 22) {
        this.pointers.set(pointerId, {
          pointerId,
          clientX: sx,
          clientY: sy,
          mode: 'protractor-ray',
          startWorldX: sx,
          startWorldY: sy,
          lastWorldX: sx,
          lastWorldY: sy,
        });
        return true;
      }
      if (Math.hypot(sx - (pr.x - pr.radius + 24), sy - (pr.y - 18)) <= 18) {
        this.instruments.protractor = null;
        this.renderLiveLayer();
        return true;
      }
      const dist = Math.hypot(sx - pr.x, sy - pr.y);
      if (dist <= pr.radius - 14 && sy <= pr.y + 8) {
        this.pointers.set(pointerId, {
          pointerId,
          clientX: sx,
          clientY: sy,
          mode: 'protractor-move',
          offsetX: sx - pr.x,
          offsetY: sy - pr.y,
          startWorldX: sx,
          startWorldY: sy,
          lastWorldX: sx,
          lastWorldY: sy,
        });
        return true;
      }
    }

    // 5. Compass pivot, close button, and pen tip
    if (this.instruments.compass) {
      const cp = this.instruments.compass;
      const penX = cp.cx + Math.cos(cp.angleRad) * cp.radius;
      const penY = cp.cy + Math.sin(cp.angleRad) * cp.radius;
      const hingeX = (cp.cx + penX) * 0.5;
      const hingeY = Math.min(cp.cy, penY) - 65;

      if (Math.hypot(sx - hingeX, sy - hingeY) <= 18) {
        this.instruments.compass = null;
        this.renderLiveLayer();
        return true;
      }
      if (Math.hypot(sx - cp.cx, sy - cp.cy) <= 20) {
        this.pointers.set(pointerId, {
          pointerId,
          clientX: sx,
          clientY: sy,
          mode: 'compass-pivot',
          offsetX: sx - cp.cx,
          offsetY: sy - cp.cy,
          startWorldX: sx,
          startWorldY: sy,
          lastWorldX: sx,
          lastWorldY: sy,
        });
        return true;
      }
      if (Math.hypot(sx - penX, sy - penY) <= 24) {
        const a0 = Math.atan2(sy - cp.cy, sx - cp.cx);
        this.pointers.set(pointerId, {
          pointerId,
          clientX: sx,
          clientY: sy,
          mode: 'compass-draw',
          compassStartRad: a0,
          compassLastRad: a0,
          startWorldX: sx,
          startWorldY: sy,
          lastWorldX: sx,
          lastWorldY: sy,
        });
        return true;
      }
    }

    return false;
  }

  private applyMagneticSnapScreen(sx: number, sy: number): { x: number; y: number } {
    if (this.instruments.ruler) {
      const snapped = snapPointToRulerEdge(sx, sy, this.instruments.ruler, 26);
      if (snapped.snapped) return { x: snapped.x, y: snapped.y };
    }
    return { x: sx, y: sy };
  }

  private extendWetInkStroke(e: PointerEvent, state: ActivePointerState): void {
    if (!state.stroke) return;
    const wView = window.innerWidth;
    const hView = window.innerHeight;
    const mapScreen = (sx: number, sy: number) => {
      if (state.zoneIndex !== undefined) {
        return clampPointToSplitZone(
          sx,
          sy,
          wView,
          hView,
          state.zoneIndex,
          this.splitCount,
        );
      }
      return this.applyMagneticSnapScreen(sx, sy);
    };

    const rawCoalesced = e.getCoalescedEvents ? e.getCoalescedEvents() : null;
    const coalesced = rawCoalesced && rawCoalesced.length > 0 ? rawCoalesced : [e];
    const minStep = 1.15 / this.viewport.scale;
    const stroke = state.stroke;
    const pts = stroke.points;
    let added = false;

    for (const ce of coalesced) {
      const mapped = mapScreen(ce.clientX, ce.clientY);
      const w = screenToWorld(mapped.x, mapped.y, this.viewport);
      const last = pts[pts.length - 1];
      if (!last || Math.hypot(w.x - last.x, w.y - last.y) >= minStep) {
        pts.push({ x: w.x, y: w.y, pressure: ce.pressure || 0.5 });
        this.expandWetDirtyRect(mapped.x, mapped.y, stroke.size * this.viewport.scale);
        added = true;
      }
    }

    if (added) {
      const dpr = getEffectiveCanvasDpr(wView);
      const useLayerOp = this.useHighlighterLayerOpacity();
      state.wetCursor = drawWetInkIncremental(
        this.wetCtx,
        dpr,
        this.viewport,
        stroke,
        state.wetCursor ?? 0,
        useLayerOp,
      );
    }

    if (this.inkPresenter && e.isTrusted && stroke.tool === 'pen') {
      try {
        this.inkPresenter.updateInkTrailStartPoint(e, {
          color: stroke.color,
          diameter: Math.max(2, stroke.size * this.viewport.scale),
        });
      } catch {
        // Ignore unsupported event
      }
    }

    // Smart Hold-to-Shape: holding pen steady for 420ms snaps freehand lines/circles/rects/triangles!
    if (stroke.tool === 'pen') {
      const drifted =
        state.holdAnchorX === undefined ||
        state.holdAnchorY === undefined ||
        Math.hypot(e.clientX - state.holdAnchorX, e.clientY - state.holdAnchorY) > 7;
      if (drifted) {
        state.holdAnchorX = e.clientX;
        state.holdAnchorY = e.clientY;
        if (state.holdSnapTimer) clearTimeout(state.holdSnapTimer);
        state.holdSnapTimer = setTimeout(() => {
          if (state.mode === 'ink' && state.stroke && state.stroke.tool === 'pen') {
            const snapped = recognizeHeldShape(
              state.stroke.points,
              state.stroke.color,
              state.stroke.size,
              state.zoneIndex,
            );
            if (snapped) {
              state.stroke = undefined;
              state.shape = snapped;
              state.snappedFromHold = true;
              state.mode = 'shape';
              this.rebuildWetCanvasFromActiveStrokes();
              this.scheduleLiveRender();
            }
          }
        }, 420);
      }
    }
  }

  private bindCanvasPointers(): void {
    const c = this.boardCanvas;
    c.addEventListener('contextmenu', (e) => e.preventDefault());

    const hasRawPointerUpdate = 'onpointerrawupdate' in window;
    if (hasRawPointerUpdate) {
      c.addEventListener('pointerrawupdate', ((ev: Event) => {
        const e = ev as PointerEvent;
        const state = this.pointers.get(e.pointerId);
        if (!state || state.mode !== 'ink' || !state.stroke) return;
        this.lastInteractionAt = Date.now();
        state.clientX = e.clientX;
        state.clientY = e.clientY;
        this.extendWetInkStroke(e, state);
      }) as EventListener);
    }

    c.addEventListener('pointerdown', (e) => {
      this.lastInteractionAt = Date.now();
      if (this.isInsideDockBounds(e.clientX, e.clientY)) return;
      if (this.popover) this.closePopover();
      c.setPointerCapture(e.pointerId);

      // Screen Crop Mode
      if (this.overlayMode === 'crop') {
        this.cropScreenRect = { x: e.clientX, y: e.clientY, width: 0, height: 0 };
        this.pointers.set(e.pointerId, {
          pointerId: e.pointerId,
          clientX: e.clientX,
          clientY: e.clientY,
          mode: 'crop-box',
          startWorldX: e.clientX,
          startWorldY: e.clientY,
          lastWorldX: e.clientX,
          lastWorldY: e.clientY,
        });
        this.renderLiveLayer();
        return;
      }

      if (this.overlayMode === 'cursor') return;

      // Classroom Geometry / Spotlight / Curtain manipulation
      if (
        this.overlayMode === 'board' &&
        this.tryInterceptInstrumentPointer(e.pointerId, e.clientX, e.clientY)
      ) {
        return;
      }

      const zoneIdx =
        this.overlayMode === 'board' && this.splitCount > 1
          ? getSplitZoneIndex(e.clientX, window.innerWidth, this.splitCount)
          : undefined;

      const clampedScreen =
        zoneIdx !== undefined
          ? clampPointToSplitZone(
              e.clientX,
              e.clientY,
              window.innerWidth,
              window.innerHeight,
              zoneIdx,
              this.splitCount,
            )
          : this.applyMagneticSnapScreen(e.clientX, e.clientY);

      const gesture = classifyPointerGesture(
        {
          pointerId: e.pointerId,
          pointerType: e.pointerType,
          clientX: clampedScreen.x,
          clientY: clampedScreen.y,
          width: e.width,
          height: e.height,
          pressure: e.pressure,
        },
        window.innerWidth,
        this.palmEraseEnabled,
      );

      const world = screenToWorld(clampedScreen.x, clampedScreen.y, this.viewport);
      const effectiveTool: ActiveTool =
        this.overlayMode === 'pen'
          ? 'pen'
          : this.overlayMode === 'eraser'
            ? 'eraser'
            : zoneIdx !== undefined
              ? this.studentZones[zoneIdx].tool
              : this.tool;

      // 1. IR Palm Erase
      if (gesture.kind === 'palm-erase') {
        if (this.overlayMode === 'board') this.store.beginTransaction();
        const rWorld = gesture.eraserRadius / this.viewport.scale;
        this.pointers.set(e.pointerId, {
          pointerId: e.pointerId,
          clientX: clampedScreen.x,
          clientY: clampedScreen.y,
          mode: 'palm-erase',
          zoneIndex: zoneIdx,
          eraserRadius: gesture.eraserRadius,
          startWorldX: world.x,
          startWorldY: world.y,
          lastWorldX: world.x,
          lastWorldY: world.y,
        });
        this.activeEraserIndicator = {
          x: clampedScreen.x,
          y: clampedScreen.y,
          r: gesture.eraserRadius,
        };
        this.eraseAtWorld(world.x, world.y, rWorld, zoneIdx);
        this.renderLiveLayer();
        return;
      }

      // 2. 2-Finger Pinch/Pan (disabled in Split-Board or Desktop Overlay so multiple students can write simultaneously!)
      if (
        this.overlayMode === 'board' &&
        this.splitCount === 1 &&
        e.pointerType === 'touch' &&
        this.pointers.size === 1
      ) {
        const first = [...this.pointers.values()][0];
        if (first.mode === 'ink' || first.mode === 'shape') {
          if (first.holdSnapTimer) clearTimeout(first.holdSnapTimer);
          first.stroke = undefined;
          first.shape = undefined;
          first.mode = 'touch-pan';
          this.rebuildWetCanvasFromActiveStrokes();
          this.pointers.set(e.pointerId, {
            pointerId: e.pointerId,
            clientX: e.clientX,
            clientY: e.clientY,
            mode: 'touch-pan',
            startWorldX: world.x,
            startWorldY: world.y,
            lastWorldX: world.x,
            lastWorldY: world.y,
          });
          this.twoFingerPrev = {
            a: { x: first.clientX, y: first.clientY },
            b: { x: e.clientX, y: e.clientY },
          };
          this.renderLiveLayer();
          return;
        }
      }

      // 3. Text
      if (effectiveTool === 'text' && this.overlayMode === 'board') {
        this.spawnFloatingTextInput(clampedScreen.x, clampedScreen.y, world.x, world.y);
        return;
      }

      // 4. Eraser
      if (effectiveTool === 'eraser') {
        if (this.overlayMode === 'board') this.store.beginTransaction();
        const rWorld = this.eraserRadius / this.viewport.scale;
        this.pointers.set(e.pointerId, {
          pointerId: e.pointerId,
          clientX: clampedScreen.x,
          clientY: clampedScreen.y,
          mode: 'eraser',
          zoneIndex: zoneIdx,
          eraserRadius: this.eraserRadius,
          startWorldX: world.x,
          startWorldY: world.y,
          lastWorldX: world.x,
          lastWorldY: world.y,
        });
        this.activeEraserIndicator = {
          x: clampedScreen.x,
          y: clampedScreen.y,
          r: this.eraserRadius,
        };
        this.eraseAtWorld(world.x, world.y, rWorld, zoneIdx);
        this.renderLiveLayer();
        return;
      }

      // 5. Select / Lasso
      if (effectiveTool === 'select' && this.overlayMode === 'board') {
        const hitUnderFinger = hitTestElementsInRect(this.store.activePage.elements, {
          x: world.x - 8,
          y: world.y - 8,
          width: 16,
          height: 16,
        });
        const touchingSelected = hitUnderFinger.some((id) => this.selectedIds.has(id));
        if (touchingSelected && this.selectedIds.size > 0) {
          this.store.beginTransaction();
          this.pointers.set(e.pointerId, {
            pointerId: e.pointerId,
            clientX: clampedScreen.x,
            clientY: clampedScreen.y,
            mode: 'lasso-move',
            startWorldX: world.x,
            startWorldY: world.y,
            lastWorldX: world.x,
            lastWorldY: world.y,
          });
        } else {
          this.selectedIds.clear();
          this.lassoRect = { x: world.x, y: world.y, width: 0, height: 0 };
          this.pointers.set(e.pointerId, {
            pointerId: e.pointerId,
            clientX: clampedScreen.x,
            clientY: clampedScreen.y,
            mode: 'lasso-box',
            startWorldX: world.x,
            startWorldY: world.y,
            lastWorldX: world.x,
            lastWorldY: world.y,
          });
          this.renderBoard();
          this.renderLiveLayer();
        }
        return;
      }

      // 6. Shape
      if (effectiveTool === 'shape' && this.overlayMode === 'board') {
        const shape: ShapeElement = {
          id: createId('shape'),
          type: 'shape',
          shape: this.shapeKind,
          x1: world.x,
          y1: world.y,
          x2: world.x,
          y2: world.y,
          color: this.penColor,
          size: this.penSize,
          zoneIndex: zoneIdx,
        };
        this.pointers.set(e.pointerId, {
          pointerId: e.pointerId,
          clientX: clampedScreen.x,
          clientY: clampedScreen.y,
          mode: 'shape',
          zoneIndex: zoneIdx,
          shape,
          startWorldX: world.x,
          startWorldY: world.y,
          lastWorldX: world.x,
          lastWorldY: world.y,
        });
        this.renderLiveLayer();
        return;
      }

      // 7. Pen or Highlighter
      const isHi = effectiveTool === 'highlighter';
      const strokeColor =
        zoneIdx !== undefined
          ? this.studentZones[zoneIdx].color
          : isHi
            ? this.highlighterColor
            : this.overlayMode !== 'board'
              ? this.overlayPenColor
              : this.penColor;

      const stroke: StrokeElement = {
        id: createId('ink'),
        type: 'stroke',
        tool: isHi ? 'highlighter' : 'pen',
        color: strokeColor,
        size: isHi ? 22 : this.penSize,
        opacity: isHi ? 0.36 : 1,
        zoneIndex: zoneIdx,
        points: [{ x: world.x, y: world.y, pressure: e.pressure || 0.5 }],
      };
      const state: ActivePointerState = {
        pointerId: e.pointerId,
        clientX: clampedScreen.x,
        clientY: clampedScreen.y,
        mode: 'ink',
        zoneIndex: zoneIdx,
        wetCursor: 0,
        stroke,
        startWorldX: world.x,
        startWorldY: world.y,
        lastWorldX: world.x,
        lastWorldY: world.y,
      };
      this.pointers.set(e.pointerId, state);

      const prevLayerOp = this.wetCanvas.style.opacity === '0.36';
      const useLayerOp = this.useHighlighterLayerOpacity();
      if (prevLayerOp !== useLayerOp && this.wetDirtyScreenRect) {
        this.rebuildWetCanvasFromActiveStrokes();
      } else {
        this.wetCanvas.style.opacity = useLayerOp ? '0.36' : '1';
        const dpr = getEffectiveCanvasDpr(window.innerWidth);
        state.wetCursor = drawWetInkIncremental(
          this.wetCtx,
          dpr,
          this.viewport,
          stroke,
          0,
          useLayerOp,
        );
        this.expandWetDirtyRect(
          clampedScreen.x,
          clampedScreen.y,
          stroke.size * this.viewport.scale,
        );
      }

      if (this.inkPresenter && e.isTrusted && stroke.tool === 'pen') {
        try {
          this.inkPresenter.updateInkTrailStartPoint(e, {
            color: stroke.color,
            diameter: Math.max(2, stroke.size * this.viewport.scale),
          });
        } catch {
          // Ignore unsupported event
        }
      }
    });

    c.addEventListener('pointermove', (e) => {
      const state = this.pointers.get(e.pointerId);
      if (!state) return;
      this.lastInteractionAt = Date.now();

      state.clientX = e.clientX;
      state.clientY = e.clientY;

      // Instrument drags
      if (state.mode === 'curtain-drag') {
        this.instruments.curtainY = Math.max(40, Math.min(window.innerHeight - 90, e.clientY));
        this.renderLiveLayer();
        return;
      }
      if (state.mode === 'spotlight-move' && this.instruments.spotlight) {
        this.instruments.spotlight.x = e.clientX - (state.offsetX ?? 0);
        this.instruments.spotlight.y = e.clientY - (state.offsetY ?? 0);
        this.renderLiveLayer();
        return;
      }
      if (state.mode === 'ruler-move' && this.instruments.ruler) {
        this.instruments.ruler.x = e.clientX - (state.offsetX ?? 0);
        this.instruments.ruler.y = e.clientY - (state.offsetY ?? 0);
        this.renderLiveLayer();
        return;
      }
      if (state.mode === 'ruler-rotate' && this.instruments.ruler) {
        this.instruments.ruler.angleRad = Math.atan2(
          e.clientY - this.instruments.ruler.y,
          e.clientX - this.instruments.ruler.x,
        );
        this.renderLiveLayer();
        return;
      }
      if (state.mode === 'protractor-move' && this.instruments.protractor) {
        this.instruments.protractor.x = e.clientX - (state.offsetX ?? 0);
        this.instruments.protractor.y = e.clientY - (state.offsetY ?? 0);
        this.renderLiveLayer();
        return;
      }
      if (state.mode === 'protractor-ray' && this.instruments.protractor) {
        const pr = this.instruments.protractor;
        pr.rayAngleDeg = measureAngleDegrees(pr.x, pr.y, e.clientX, e.clientY, pr.angleRad);
        this.renderLiveLayer();
        return;
      }
      if (state.mode === 'compass-pivot' && this.instruments.compass) {
        this.instruments.compass.cx = e.clientX - (state.offsetX ?? 0);
        this.instruments.compass.cy = e.clientY - (state.offsetY ?? 0);
        this.renderLiveLayer();
        return;
      }
      if (state.mode === 'compass-draw' && this.instruments.compass) {
        const cp = this.instruments.compass;
        const currRad = Math.atan2(e.clientY - cp.cy, e.clientX - cp.cx);
        let delta = currRad - (state.compassLastRad ?? currRad);
        if (delta > Math.PI) delta -= Math.PI * 2;
        if (delta < -Math.PI) delta += Math.PI * 2;
        const nextTotal = (state.compassLastRad ?? currRad) + delta;
        state.compassLastRad = nextTotal;
        cp.angleRad = currRad;
        // Live preview stroke
        state.stroke = buildCompassStroke(
          cp.cx,
          cp.cy,
          cp.radius,
          state.compassStartRad ?? currRad,
          nextTotal,
          this.penColor,
          this.penSize,
          this.viewport.scale,
          this.viewport.panX,
          this.viewport.panY,
        );
        this.renderLiveLayer();
        return;
      }

      if (state.mode === 'crop-box') {
        this.cropScreenRect = normalizeRect(
          state.startWorldX,
          state.startWorldY,
          e.clientX,
          e.clientY,
        );
        this.renderLiveLayer();
        return;
      }

      // Dynamic IR palm expansion mid-stroke
      if (
        state.mode === 'ink' &&
        e.pointerType === 'touch' &&
        state.stroke &&
        state.stroke.points.length < 10
      ) {
        const g = classifyPointerGesture(
          {
            pointerId: e.pointerId,
            pointerType: e.pointerType,
            clientX: e.clientX,
            clientY: e.clientY,
            width: e.width,
            height: e.height,
            pressure: e.pressure,
          },
          window.innerWidth,
          this.palmEraseEnabled,
        );
        if (g.kind === 'palm-erase') {
          if (state.holdSnapTimer) clearTimeout(state.holdSnapTimer);
          state.stroke = undefined;
          state.mode = 'palm-erase';
          state.eraserRadius = g.eraserRadius;
          this.rebuildWetCanvasFromActiveStrokes();
          if (this.overlayMode === 'board') this.store.beginTransaction();
        }
      }

      if (state.mode === 'touch-pan') {
        const panPointers = [...this.pointers.values()].filter((p) => p.mode === 'touch-pan');
        if (panPointers.length >= 2 && this.twoFingerPrev) {
          const [pA, pB] = panPointers;
          const currA = { x: pA.clientX, y: pA.clientY };
          const currB = { x: pB.clientX, y: pB.clientY };
          this.viewport = computeTwoFingerTransform(
            this.viewport,
            this.twoFingerPrev.a,
            this.twoFingerPrev.b,
            currA,
            currB,
          );
          this.twoFingerPrev = { a: currA, b: currB };
          this.scheduleBoardRender();
          this.scheduleLiveRender();
        }
        return;
      }

      const mapScreen = (sx: number, sy: number) => {
        if (state.zoneIndex !== undefined) {
          return clampPointToSplitZone(
            sx,
            sy,
            window.innerWidth,
            window.innerHeight,
            state.zoneIndex,
            this.splitCount,
          );
        }
        return this.applyMagneticSnapScreen(sx, sy);
      };

      const ptScreen = mapScreen(e.clientX, e.clientY);
      const world = screenToWorld(ptScreen.x, ptScreen.y, this.viewport);

      if (state.mode === 'ink' && state.stroke) {
        if (hasRawPointerUpdate && e.isTrusted) return;
        this.extendWetInkStroke(e, state);
        return;
      }

      if (state.mode === 'palm-erase' || state.mode === 'eraser') {
        const rScreen = state.eraserRadius ?? this.eraserRadius;
        const rWorld = rScreen / this.viewport.scale;
        this.activeEraserIndicator = { x: ptScreen.x, y: ptScreen.y, r: rScreen };
        if (Math.hypot(world.x - state.lastWorldX, world.y - state.lastWorldY) >= 2.0 / this.viewport.scale) {
          state.lastWorldX = world.x;
          state.lastWorldY = world.y;
          this.eraseAtWorld(world.x, world.y, rWorld, state.zoneIndex);
        }
        this.scheduleLiveRender();
        return;
      }

      if (state.mode === 'shape' && state.shape) {
        if (!state.snappedFromHold || state.shape.shape === 'line') {
          state.shape.x2 = world.x;
          state.shape.y2 = world.y;
          this.scheduleLiveRender();
        }
        return;
      }

      if (state.mode === 'lasso-box') {
        this.lassoRect = normalizeRect(state.startWorldX, state.startWorldY, world.x, world.y);
        this.scheduleLiveRender();
        return;
      }

      if (state.mode === 'lasso-move') {
        const dx = world.x - state.lastWorldX;
        const dy = world.y - state.lastWorldY;
        state.lastWorldX = world.x;
        state.lastWorldY = world.y;
        this.store.updateElementsLive(
          translateElements(this.store.activePage.elements, this.selectedIds, dx, dy),
        );
      }
    });

    const finishPointer = (e: PointerEvent) => {
      const state = this.pointers.get(e.pointerId);
      if (!state) return;
      if (state.holdSnapTimer) clearTimeout(state.holdSnapTimer);
      this.pointers.delete(e.pointerId);

      if (state.mode === 'crop-box' && this.cropScreenRect) {
        const rect = this.cropScreenRect;
        this.cropScreenRect = null;
        this.renderLiveLayer();
        if (rect.width >= 24 && rect.height >= 24) {
          void this.executeScreenCropToBoard(rect);
        }
        return;
      }

      let needLiveRender = true;

      if ((state.mode === 'ink' || state.mode === 'compass-draw') && state.stroke && state.stroke.points.length > 0) {
        if (this.overlayMode === 'board') {
          stampElementOnBoard(this.boardCtx, window.innerWidth, state.stroke, this.viewport);
          this.skipNextFullBoardRender = true;
          try {
            this.store.addElement(state.stroke);
          } finally {
            this.skipNextFullBoardRender = false;
          }
        } else {
          this.overlayElements = [...this.overlayElements, state.stroke];
          stampElementOnBoard(this.boardCtx, window.innerWidth, state.stroke, {
            panX: 0,
            panY: 0,
            scale: 1,
          });
        }
        this.rebuildWetCanvasFromActiveStrokes();
        if (state.mode === 'ink') {
          needLiveRender = false;
        }
      } else if (state.mode === 'shape' && state.shape) {
        if (Math.hypot(state.shape.x2 - state.shape.x1, state.shape.y2 - state.shape.y1) > 4) {
          if (this.overlayMode === 'board') {
            stampElementOnBoard(this.boardCtx, window.innerWidth, state.shape, this.viewport);
            this.skipNextFullBoardRender = true;
            try {
              this.store.addElement(state.shape);
            } finally {
              this.skipNextFullBoardRender = false;
            }
          } else {
            this.overlayElements = [...this.overlayElements, state.shape];
            stampElementOnBoard(this.boardCtx, window.innerWidth, state.shape, {
              panX: 0,
              panY: 0,
              scale: 1,
            });
          }
        }
        this.rebuildWetCanvasFromActiveStrokes();
      } else if (state.mode === 'palm-erase' || state.mode === 'eraser' || state.mode === 'lasso-move') {
        this.activeEraserIndicator = null;
        if (this.overlayMode === 'board') {
          this.store.commitTransaction();
        }
      } else if (state.mode === 'lasso-box' && this.lassoRect) {
        const hits = hitTestElementsInRect(this.store.activePage.elements, this.lassoRect);
        this.selectedIds = new Set(hits);
        this.lassoRect = null;
        this.renderBoard();
      } else if (this.wetDirtyScreenRect) {
        this.rebuildWetCanvasFromActiveStrokes();
      }

      if (this.pointers.size < 2) {
        this.twoFingerPrev = null;
      }
      if (needLiveRender) {
        this.renderLiveLayer();
      }
    };

    c.addEventListener('pointerup', finishPointer);
    c.addEventListener('pointercancel', finishPointer);

    c.addEventListener(
      'wheel',
      (e) => {
        if (this.overlayMode !== 'board' || this.splitCount > 1) return;
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) {
          const factor = e.deltaY < 0 ? 1.08 : 0.92;
          const nextScale = Math.max(0.35, Math.min(4.0, this.viewport.scale * factor));
          const wx = (e.clientX - this.viewport.panX) / this.viewport.scale;
          const wy = (e.clientY - this.viewport.panY) / this.viewport.scale;
          this.viewport = {
            scale: nextScale,
            panX: e.clientX - wx * nextScale,
            panY: e.clientY - wy * nextScale,
          };
        } else {
          this.viewport.panX -= e.deltaX;
          this.viewport.panY -= e.deltaY;
        }
        this.renderBoard();
        this.renderLiveLayer();
      },
      { passive: false },
    );
  }

  private eraseAtWorld(wx: number, wy: number, rWorld: number, zoneIdx?: number): void {
    const eraseFn = this.partialEraser ? eraseElementsPartialAtPoint : eraseElementsAtPoint;
    if (this.overlayMode === 'board') {
      this.store.updateElementsLive(
        eraseFn(this.store.activePage.elements, wx, wy, rWorld, zoneIdx),
      );
    } else {
      const next = eraseFn(this.overlayElements, wx, wy, rWorld);
      if (next !== this.overlayElements) {
        this.overlayElements = next;
        this.scheduleBoardRender();
      }
    }
  }

  private compressImageDataUrl(rawDataUrl: string, maxW = 1920, quality = 0.85): Promise<string> {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const scale = img.naturalWidth > maxW ? maxW / img.naturalWidth : 1;
        const tw = Math.max(2, Math.round(img.naturalWidth * scale));
        const th = Math.max(2, Math.round(img.naturalHeight * scale));
        const off = document.createElement('canvas');
        off.width = tw;
        off.height = th;
        const ctx = off.getContext('2d');
        if (!ctx) {
          resolve(rawDataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, tw, th);
        resolve(off.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => resolve(rawDataUrl);
      img.src = rawDataUrl;
    });
  }

  private async captureOverlayPageToDeck(showToastBanner: boolean): Promise<boolean> {
    try {
      let dataUrl: string;
      if (isTauriRuntime()) {
        const { invoke } = await import('@tauri-apps/api/core');
        const rawPng = await invoke<string>('capture_full_screen');
        dataUrl = await this.compressImageDataUrl(rawPng, 1920, 0.85);
      } else {
        dataUrl = this.boardCanvas.toDataURL('image/jpeg', 0.85);
      }

      const bgSlide = {
        id: createId('desk-page'),
        type: 'image' as const,
        x: 0,
        y: 0,
        width: window.innerWidth,
        height: window.innerHeight,
        dataUrl: registerBinaryImageAsset(dataUrl),
        locked: true,
      };
      const clonedStrokes: BoardElement[] = this.overlayElements.map((el) =>
        el.type === 'stroke'
          ? {
              ...el,
              id: createId('ov-ink'),
              points: el.points.map((pt) => ({ ...pt })),
            }
          : { ...el, id: createId('ov-el') },
      );

      const slideElements: BoardElement[] = [bgSlide, ...clonedStrokes];

      // If page 1 is still completely blank, populate page 1 directly instead of leaving an empty chalkboard slide!
      if (this.store.doc.pages.length === 1 && this.store.doc.pages[0].elements.length === 0) {
        const p0 = this.store.doc.pages[0];
        p0.background = 'white';
        p0.pattern = 'none';
        p0.showMargin = false;
        this.store.updateElementsLive(slideElements);
      } else {
        const idx = this.store.insertPageWithElements(slideElements, 'white');
        this.store.doc.pages[idx].pattern = 'none';
        this.store.doc.pages[idx].showMargin = false;
      }

      this.overlayElements = [];
      this.overlayCapturedSlides += 1;
      this.renderBoard();

      if (isTauriRuntime()) {
        const { emit } = await import('@tauri-apps/api/event');
        await emit('overlay-deck-count', { count: this.overlayCapturedSlides });
      }
      if (showToastBanner) {
        this.showToast(`📸 #${this.overlayCapturedSlides} — ${t(this.lang, 'capturePageSaved')}`);
      }
      return true;
    } catch (err) {
      this.showToast(String(err));
      return false;
    }
  }

  private async exportOverlayDeckPdf(): Promise<void> {
    try {
      // Automatically capture the live annotated screen if there is uncaptured ink or zero slides yet!
      if (this.overlayElements.length > 0 || this.overlayCapturedSlides === 0) {
        await this.captureOverlayPageToDeck(false);
      }

      const stamp = new Date().toISOString().slice(0, 16).replace('T', '_').replace(':', '-');
      const fileName = `OpenNote_${stamp}.pdf`;
      const bytes = await exportDocumentToPdfBytes(this.store.doc, {
        printFriendlyWhite: false,
        pageWidth: window.innerWidth || 1920,
        pageHeight: window.innerHeight || 1080,
        evaluationNotice: this.licenseState.showPdfEvalFooter ? PDF_EVAL_FOOTER_TEXT : undefined,
      });

      if (isTauriRuntime()) {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('save_pdf_and_open_classroom', {
          fileName,
          pdfBytes: Array.from(bytes),
        });
      } else {
        triggerBrowserDownload(bytes, fileName, 'application/pdf');
      }
    } catch (err) {
      this.showToast(String(err));
    }
  }

  private async executeScreenCropToBoard(rect: RectBounds): Promise<void> {
    try {
      let dataUrl: string;
      if (isTauriRuntime()) {
        const { invoke } = await import('@tauri-apps/api/core');
        dataUrl = await invoke<string>('capture_screen_region', {
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
          scaleFactor: window.devicePixelRatio || 1,
        });
        await invoke('set_desktop_overlay_mode', { mode: 'board' });
      } else {
        // Browser dev fallback: crop current board canvas region
        const off = document.createElement('canvas');
        off.width = Math.round(rect.width);
        off.height = Math.round(rect.height);
        const octx = off.getContext('2d')!;
        const dpr = window.devicePixelRatio || 1;
        octx.drawImage(
          this.boardCanvas,
          rect.x * dpr,
          rect.y * dpr,
          rect.width * dpr,
          rect.height * dpr,
          0,
          0,
          off.width,
          off.height,
        );
        dataUrl = off.toDataURL('image/png');
        this.overlayMode = 'board';
      }

      const cx = Math.round((window.innerWidth - rect.width) * 0.5);
      const cy = Math.round((window.innerHeight - rect.height) * 0.42);
      this.viewport = { panX: 0, panY: 0, scale: 1 };
      this.store.insertPageWithElements(
        [
          {
            id: createId('snip'),
            type: 'image',
            x: Math.max(24, cx),
            y: Math.max(24, cy),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
            dataUrl: registerBinaryImageAsset(dataUrl),
            locked: false,
          },
        ],
        this.store.activePage.background,
      );
      this.renderUiShell();
    } catch (err) {
      this.showToast(String(err));
    }
  }

  private spawnFloatingTextInput(sx: number, sy: number, wx: number, wy: number): void {
    const wrap = document.createElement('div');
    wrap.className = 'floating-text-wrap';
    wrap.style.left = `${Math.max(12, Math.min(window.innerWidth - 330, sx))}px`;
    wrap.style.top = `${Math.max(12, Math.min(window.innerHeight - 130, sy - 22))}px`;

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'floating-text-editor';
    input.placeholder = t(this.lang, 'enterTextPrompt');
    input.style.color = this.penColor;

    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'floating-text-btn ok';
    okBtn.textContent = '✓';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'floating-text-btn cancel';
    cancelBtn.textContent = '✕';

    wrap.append(input, okBtn, cancelBtn);
    this.rootEl.appendChild(wrap);
    input.focus();

    let settled = false;
    const commit = () => {
      if (settled) return;
      settled = true;
      const val = input.value.trim();
      wrap.remove();
      if (val) {
        this.store.addElement({
          id: createId('txt'),
          type: 'text',
          x: wx,
          y: wy,
          text: val,
          color: this.penColor,
          fontSize: 30,
        });
      }
    };
    const cancel = () => {
      if (settled) return;
      settled = true;
      wrap.remove();
    };

    okBtn.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      commit();
    });
    cancelBtn.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      cancel();
    });
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') commit();
      else if (ev.key === 'Escape') cancel();
    });
    input.addEventListener('blur', commit);
  }

  private renderBoard(): void {
    this.syncRootWindowOpacity();
    if (this.overlayMode !== 'board') {
      renderBoardPage(
        this.boardCtx,
        window.innerWidth,
        window.innerHeight,
        {
          id: 'overlay',
          background: 'transparent',
          pattern: 'none',
          elements: this.overlayElements,
        },
        { panX: 0, panY: 0, scale: 1 },
        new Set(),
        () => this.renderBoard(),
        'transparent',
      );
      return;
    }

    renderBoardPage(
      this.boardCtx,
      window.innerWidth,
      window.innerHeight,
      this.store.activePage,
      this.viewport,
      this.selectedIds,
      () => this.renderBoard(),
    );
  }

  private renderLiveLayer(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = getEffectiveCanvasDpr(w);
    const ctx = this.liveCtx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.liveCanvas.width, this.liveCanvas.height);

    ctx.save();
    ctx.scale(dpr, dpr);

    // 1. Multi-Student Split-Board Column Dividers & Headers
    if (this.overlayMode === 'board' && this.splitCount > 1) {
      const colW = w / this.splitCount;
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)';
      ctx.lineWidth = 3;
      ctx.setLineDash([10, 8]);
      for (let i = 1; i < this.splitCount; i++) {
        ctx.beginPath();
        ctx.moveTo(i * colW, 0);
        ctx.lineTo(i * colW, h);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.font = '700 14px system-ui, sans-serif';
      for (let i = 0; i < this.splitCount; i++) {
        ctx.fillText(`${t(this.lang, 'studentZone')} ${i + 1}`, i * colW + 18, 28);
      }
      ctx.restore();
    }

    // 2. World-space live strokes, shapes, and lasso box
    ctx.save();
    ctx.translate(this.viewport.panX, this.viewport.panY);
    ctx.scale(this.viewport.scale, this.viewport.scale);

    for (const p of this.pointers.values()) {
      if (p.mode === 'compass-draw' && p.stroke) drawElement(ctx, p.stroke, undefined, false);
      if (p.shape) drawElement(ctx, p.shape, undefined, false);
    }

    if (this.lassoRect) {
      ctx.strokeStyle = '#38BDF8';
      ctx.fillStyle = 'rgba(56, 189, 248, 0.12)';
      ctx.lineWidth = 1.5 / this.viewport.scale;
      ctx.setLineDash([6 / this.viewport.scale, 4 / this.viewport.scale]);
      ctx.fillRect(this.lassoRect.x, this.lassoRect.y, this.lassoRect.width, this.lassoRect.height);
      ctx.strokeRect(
        this.lassoRect.x,
        this.lassoRect.y,
        this.lassoRect.width,
        this.lassoRect.height,
      );
    }
    ctx.restore();

    // 3. Classroom Geometry Instruments, Spotlight & Curtain
    if (this.overlayMode === 'board') {
      drawClassroomInstruments(ctx, w, h, this.instruments);
    }

    // 4. Desktop Screen Crop Veil
    if (this.overlayMode === 'crop') {
      ctx.save();
      ctx.fillStyle = 'rgba(10, 15, 24, 0.38)';
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      if (this.cropScreenRect) {
        ctx.rect(
          this.cropScreenRect.x,
          this.cropScreenRect.y,
          this.cropScreenRect.width,
          this.cropScreenRect.height,
        );
      }
      ctx.fill('evenodd');

      if (this.cropScreenRect) {
        ctx.strokeStyle = '#10B981';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([8, 5]);
        ctx.strokeRect(
          this.cropScreenRect.x,
          this.cropScreenRect.y,
          this.cropScreenRect.width,
          this.cropScreenRect.height,
        );
      }

      ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.beginPath();
      ctx.roundRect(w * 0.5 - 240, 18, 480, 38, 19);
      ctx.fill();
      ctx.fillStyle = '#6EE7B7';
      ctx.font = '700 13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(t(this.lang, 'cropInstruction'), w * 0.5, 42);
      ctx.restore();
    }

    // 5. Glowing Palm / Eraser Ring
    if (this.activeEraserIndicator) {
      const { x, y, r } = this.activeEraserIndicator;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.9)';
      ctx.lineWidth = 2.5;
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();
  }

  private showToast(msg: string): void {
    const el = document.createElement('div');
    el.className = 'toast-banner';
    el.textContent = msg;
    this.rootEl.appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }

  private closePopover(): void {
    this.popover = null;
    this.confirmingNewLesson = false;
    this.editingLicenseInline = false;
    if (this.popoverEl) {
      this.popoverEl.remove();
      this.popoverEl = null;
    }
  }

  private togglePopover(kind: PopoverKind): void {
    if (this.popover === kind) {
      this.closePopover();
      return;
    }
    this.closePopover();
    this.popover = kind;
    this.renderPopover();
  }

  private async setOverlayMode(mode: OverlayMode): Promise<void> {
    this.closePopover();
    if (isTauriRuntime()) {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('set_desktop_overlay_mode', { mode });
    } else {
      this.overlayMode = mode;
      this.renderBoard();
      this.renderLiveLayer();
      this.renderUiShell();
    }
  }

  private renderUiShell(): void {
    const L = this.lang;

    // In Desktop Overlay mode: Tauri uses the native 2nd Dock window; Browser Dev renders a compact floating pill!
    if (this.overlayMode !== 'board') {
      if (isTauriRuntime()) {
        this.uiLayer.innerHTML = '';
        return;
      }
      this.uiLayer.innerHTML = `
        <div style="position:fixed;bottom:18px;left:24px;z-index:80;">
          <div class="floating-pill-dock">
            <button class="dock-btn ${this.overlayMode === 'cursor' ? 'active' : ''}" data-ov="cursor">${ICONS.cursor}<span class="dock-label">${t(L, 'cursorMode')}</span></button>
            <button class="dock-btn ${this.overlayMode === 'pen' ? 'active' : ''}" data-ov="pen">${ICONS.pen}<span class="dock-label">${t(L, 'pen')}</span></button>
            <button class="dock-btn ${this.overlayMode === 'eraser' ? 'active' : ''}" data-ov="eraser">${ICONS.eraser}<span class="dock-label">${t(L, 'eraser')}</span></button>
            <button class="dock-btn ${this.overlayMode === 'crop' ? 'active' : ''}" data-ov="crop">${ICONS.crop}<span class="dock-label">${t(L, 'cropToBoard')}</span></button>
            <div class="dock-divider"></div>
            <button class="dock-btn classroom-highlight" data-ov="board">${ICONS.board}<span class="dock-label">${t(L, 'boardMode')}</span></button>
          </div>
        </div>
      `;
      this.uiLayer.querySelectorAll<HTMLButtonElement>('[data-ov]').forEach((b) => {
        b.addEventListener('click', () => void this.setOverlayMode(b.dataset.ov as OverlayMode));
      });
      return;
    }

    const pIdx = this.store.doc.activePageIndex + 1;
    const pTotal = this.store.doc.pages.length;

    const splitBarsHtml =
      this.splitCount > 1
        ? Array.from({ length: this.splitCount }, (_, zi) => {
            const cfg = this.studentZones[zi];
            const leftPct = ((zi + 0.5) * 100) / this.splitCount;
            return `
              <div class="split-zone-bar" style="left:${leftPct}%;transform:translateX(-50%);">
                ${['#FFFFFF', '#FACC15', '#38BDF8', '#4ADE80']
                  .map(
                    (col) => `
                  <button class="color-swatch ${cfg.tool === 'pen' && cfg.color === col ? 'selected' : ''}"
                    style="width:28px;height:28px;background:${col};"
                    data-zcol="${zi}:${col}"></button>
                `,
                  )
                  .join('')}
                <button class="action-chip ${cfg.tool === 'eraser' ? 'selected' : ''}"
                  style="min-height:30px;padding:2px 8px;font-size:12px;"
                  data-zerase="${zi}">🧽</button>
              </div>
            `;
          }).join('')
        : '';

    this.uiLayer.innerHTML = `
      ${splitBarsHtml}
      <div class="bottom-zone ${this.dockSwapped ? 'swapped' : ''}">
        <!-- Left Cluster -->
        <div class="dock-cluster">
          <img src="/opennote-mark.svg" alt="OpenNote" class="on-dock-seal" data-nav="guide" style="cursor:pointer;background:transparent;padding:0;border-radius:10px;" title="${t(L, 'guideBtn')}" />
          <button class="dock-btn ${this.popover === 'menu' ? 'active' : ''}" data-nav="menu">
            ${ICONS.menu}
            <span class="dock-label">${t(L, 'menu')}</span>
          </button>
          <button class="dock-btn classroom-highlight" data-nav="classroom">
            ${ICONS.classroom}
            <span class="dock-label">Classroom</span>
          </button>
          <button class="dock-btn" data-nav="desktop">
            ${ICONS.desktop}
            <span class="dock-label">${t(L, 'desktopMode')}</span>
          </button>
          ${
            this.pendingUpdate && !this.updateDismissed
              ? `
            <button class="dock-btn classroom-highlight" data-nav="apply-update" title="v${this.pendingUpdate.version}">
              ${ICONS.refresh}
              <span class="dock-label">v${this.pendingUpdate.version}</span>
            </button>`
              : ''
          }
        </div>

        <!-- Center Cluster -->
        <div class="dock-cluster center-cluster">
          <button class="dock-btn ${this.tool === 'select' ? 'active' : ''}" data-tool="select">
            ${ICONS.select}
            <span class="dock-label">${t(L, 'select')}</span>
          </button>
          <button class="dock-btn ${this.tool === 'pen' ? 'active' : ''}" data-tool="pen">
            ${ICONS.pen}
            <span class="color-dot-indicator" style="background:${this.penColor}"></span>
            <span class="dock-label">${t(L, 'pen')}</span>
          </button>
          <div class="inline-color-strip">
            ${(isDarkTheme(this.store.activePage.background)
              ? ['#FFFFFF', '#FACC15', '#38BDF8', '#FB7185', '#4ADE80']
              : ['#1D4ED8', '#1E293B', '#EF4444', '#16A34A', '#D97706']
            )
              .map(
                (col) => `
              <button class="quick-color-dot ${this.tool === 'pen' && this.penColor === col ? 'selected' : ''}"
                data-quickcol="${col}"
                style="background:${col};"></button>
            `,
              )
              .join('')}
          </div>
          <button class="dock-btn ${this.tool === 'highlighter' ? 'active' : ''}" data-tool="highlighter">
            ${ICONS.highlighter}
            <span class="color-dot-indicator" style="background:${this.highlighterColor}"></span>
            <span class="dock-label">${t(L, 'highlighter')}</span>
          </button>
          <button class="dock-btn ${this.tool === 'eraser' ? 'active' : ''}" data-tool="eraser">
            ${ICONS.eraser}
            <span class="dock-label">${t(L, 'eraser')}</span>
          </button>
          <button class="dock-btn ${this.tool === 'shape' ? 'active' : ''}" data-tool="shape">
            ${ICONS.shapes}
            <span class="dock-label">${t(L, 'shapes')}</span>
          </button>
          <button class="dock-btn ${this.tool === 'text' ? 'active' : ''}" data-tool="text">
            ${ICONS.text}
            <span class="dock-label">${t(L, 'text')}</span>
          </button>
          <button class="dock-btn ${this.popover === 'notebook' || this.store.activePage.pattern !== 'none' ? 'active' : ''}" data-nav="notebook">
            ${ICONS.notebook}
            <span class="dock-label">${t(L, 'notebookBtn')}</span>
          </button>
          <button class="dock-btn ${this.popover === 'tools' || this.splitCount > 1 ? 'active' : ''}" data-nav="tools">
            ${ICONS.tools}
            <span class="dock-label">${t(L, 'magicBox')}</span>
          </button>
          <div class="dock-divider"></div>
          <button class="dock-btn" data-nav="undo" ${!this.store.canUndo ? 'disabled' : ''}>
            ${ICONS.undo}
            <span class="dock-label">${t(L, 'undo')}</span>
          </button>
          <button class="dock-btn" data-nav="redo" ${!this.store.canRedo ? 'disabled' : ''}>
            ${ICONS.redo}
            <span class="dock-label">${t(L, 'redo')}</span>
          </button>
          <button class="dock-btn" data-nav="swap" title="${t(L, 'swapDockSide')}">
            ${ICONS.swap}
          </button>
        </div>

        <!-- Right Cluster -->
        <div class="dock-cluster">
          <button class="dock-btn" data-nav="prev-page" ${pIdx <= 1 ? 'disabled' : ''}>
            ${ICONS.prev}
          </button>
          <button class="dock-btn page-counter-btn" data-nav="pages">
            <span>${pIdx} / ${pTotal}</span>
          </button>
          <button class="dock-btn" data-nav="next-page" ${pIdx >= pTotal ? 'disabled' : ''}>
            ${ICONS.next}
          </button>
          <button class="dock-btn" data-nav="add-page" title="${t(L, 'newPage')}">
            ${ICONS.plus}
          </button>
        </div>
      </div>
    `;

    // Split-board per-student mini toolbars
    this.uiLayer.querySelectorAll<HTMLButtonElement>('[data-zcol]').forEach((b) => {
      b.addEventListener('click', () => {
        const [ziStr, col] = b.dataset.zcol!.split(':');
        const zi = Number(ziStr);
        this.studentZones[zi] = { color: col, tool: 'pen' };
        this.renderUiShell();
      });
    });
    this.uiLayer.querySelectorAll<HTMLButtonElement>('[data-zerase]').forEach((b) => {
      b.addEventListener('click', () => {
        const zi = Number(b.dataset.zerase);
        this.studentZones[zi] = { ...this.studentZones[zi], tool: 'eraser' };
        this.renderUiShell();
      });
    });

    this.uiLayer.querySelectorAll<HTMLButtonElement>('[data-quickcol]').forEach((b) => {
      b.addEventListener('click', () => {
        this.penColor = b.dataset.quickcol!;
        this.tool = 'pen';
        this.closePopover();
        this.renderUiShell();
      });
    });

    this.uiLayer.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const picked = btn.dataset.tool as ActiveTool;
        if (picked === 'pen' && this.tool === 'pen') {
          this.togglePopover('pen');
          return;
        }
        if (picked === 'eraser' && this.tool === 'eraser') {
          this.togglePopover('eraser');
          return;
        }
        if (picked === 'shape') {
          this.tool = 'shape';
          this.togglePopover('shapes');
          this.renderUiShell();
          return;
        }
        this.closePopover();
        this.tool = picked;
        if (picked === 'pen' || picked === 'eraser') {
          this.togglePopover(picked);
        }
        this.renderUiShell();
      });
    });

    this.uiLayer.querySelector('[data-nav="menu"]')?.addEventListener('click', () => {
      this.togglePopover('menu');
    });
    this.uiLayer.querySelector('[data-nav="notebook"]')?.addEventListener('click', () => {
      this.togglePopover('notebook');
    });
    this.uiLayer.querySelector('[data-nav="tools"]')?.addEventListener('click', () => {
      this.togglePopover('tools');
    });
    this.uiLayer.querySelector('[data-nav="classroom"]')?.addEventListener('click', () => {
      this.closePopover();
      openClassroomModal(
        this.rootEl,
        this.store.doc,
        this.lang,
        this.classroomSession,
        (m) => this.showToast(m),
        this.licenseState.showPdfEvalFooter ? PDF_EVAL_FOOTER_TEXT : undefined,
      );
    });
    this.uiLayer.querySelector('[data-nav="desktop"]')?.addEventListener('click', () => {
      void this.setOverlayMode('cursor');
    });
    this.uiLayer.querySelector('[data-nav="apply-update"]')?.addEventListener('click', () => {
      void this.promptAndInstallUpdate();
    });
    this.uiLayer.querySelectorAll('[data-nav="guide"]').forEach((el) => {
      el.addEventListener('click', () => {
        this.closePopover();
        openTeacherGuideModal(
          this.rootEl,
          this.lang,
          (nextLang) => {
            this.lang = nextLang;
            localStorage.setItem('opennote_lang', nextLang);
            localStorage.setItem('opennode_lang', nextLang);
            this.renderUiShell();
            this.renderLiveLayer();
          },
          (action) => void this.runGuideQuickAction(action),
        );
      });
    });
    this.uiLayer.querySelector('[data-nav="undo"]')?.addEventListener('click', () => {
      this.store.undo();
    });
    this.uiLayer.querySelector('[data-nav="redo"]')?.addEventListener('click', () => {
      this.store.redo();
    });
    this.uiLayer.querySelector('[data-nav="swap"]')?.addEventListener('click', () => {
      this.dockSwapped = !this.dockSwapped;
      localStorage.setItem('opennote_swapped', this.dockSwapped ? '1' : '0');
      this.renderUiShell();
    });
    this.uiLayer.querySelector('[data-nav="prev-page"]')?.addEventListener('click', () => {
      this.viewport = { panX: 0, panY: 0, scale: 1 };
      this.store.goToPage(this.store.doc.activePageIndex - 1);
      this.renderUiShell();
    });
    this.uiLayer.querySelector('[data-nav="next-page"]')?.addEventListener('click', () => {
      this.viewport = { panX: 0, panY: 0, scale: 1 };
      this.store.goToPage(this.store.doc.activePageIndex + 1);
      this.renderUiShell();
    });
    this.uiLayer.querySelector('[data-nav="add-page"]')?.addEventListener('click', () => {
      this.viewport = { panX: 0, panY: 0, scale: 1 };
      this.store.addPage(true);
      this.renderUiShell();
    });
    this.uiLayer.querySelector('[data-nav="pages"]')?.addEventListener('click', () => {
      this.togglePopover('pages');
    });

    if (this.popover) this.renderPopover();
  }

  private renderPopover(): void {
    if (this.popoverEl) this.popoverEl.remove();
    if (!this.popover) return;

    const L = this.lang;
    const panel = document.createElement('div');
    panel.className = 'popover-panel';
    if (this.popover === 'menu') {
      panel.classList.add(this.dockSwapped ? 'align-right' : 'align-left');
    } else if (this.popover === 'pages') {
      panel.classList.add(this.dockSwapped ? 'align-left' : 'align-right');
    }

    if (this.popover === 'pen') {
      panel.innerHTML = `
        <p class="popover-section-title">${t(L, 'pen')}</p>
        <div class="swatch-row" style="margin-bottom:12px;">
          ${CHALK_PALETTE.map(
            (c) => `
            <button class="color-swatch ${this.penColor === c ? 'selected' : ''}" data-color="${c}" style="background:${c}"></button>
          `,
          ).join('')}
        </div>
        <div class="size-row">
          ${PEN_SIZES.map(
            (sz) => `
            <button class="size-pill ${this.penSize === sz ? 'selected' : ''}" data-size="${sz}">
              <span style="width:${sz * 1.4}px;height:${sz * 1.4}px;border-radius:50%;background:currentColor;"></span>
              ${sz}px
            </button>
          `,
          ).join('')}
        </div>
      `;
      panel.querySelectorAll<HTMLButtonElement>('[data-color]').forEach((b) => {
        b.addEventListener('click', () => {
          this.penColor = b.dataset.color!;
          this.closePopover();
          this.renderUiShell();
        });
      });
      panel.querySelectorAll<HTMLButtonElement>('[data-size]').forEach((b) => {
        b.addEventListener('click', () => {
          this.penSize = Number(b.dataset.size);
          this.closePopover();
          this.renderUiShell();
        });
      });
    } else if (this.popover === 'eraser') {
      panel.innerHTML = `
        <p class="popover-section-title">${t(L, 'eraser')}</p>
        <div class="chip-grid" style="margin-bottom:10px;">
          <button class="action-chip ${this.partialEraser ? 'selected' : ''}" data-emode="partial">✂️ ${t(L, 'eraserPartial')}</button>
          <button class="action-chip ${!this.partialEraser ? 'selected' : ''}" data-emode="whole">🧹 ${t(L, 'eraserWhole')}</button>
        </div>
        <button class="action-chip ${this.palmEraseEnabled ? 'selected' : ''}" style="width:100%;margin-bottom:10px;justify-content:center;" data-palm-toggle>
          ✋ ${t(L, 'palmErase')}: ${this.palmEraseEnabled ? 'ON' : 'OFF'}
        </button>
        <div class="size-row">
          ${[20, 34, 56]
            .map(
              (r) => `
            <button class="size-pill ${this.eraserRadius === r ? 'selected' : ''}" data-er="${r}">${r}px</button>
          `,
            )
            .join('')}
        </div>
        <div class="slide-clear-wrap">
          <input type="range" min="0" max="100" value="0" class="slide-clear-input" />
        </div>
        <div class="slide-clear-hint">👉 ${t(L, 'slideToClear')}</div>
      `;
      panel.querySelectorAll<HTMLButtonElement>('[data-emode]').forEach((b) => {
        b.addEventListener('click', () => {
          this.partialEraser = b.dataset.emode === 'partial';
          this.renderPopover();
        });
      });
      panel.querySelector<HTMLButtonElement>('[data-palm-toggle]')?.addEventListener('click', () => {
        this.palmEraseEnabled = !this.palmEraseEnabled;
        localStorage.setItem('opennote_palm_erase', this.palmEraseEnabled ? '1' : '0');
        this.renderPopover();
      });
      panel.querySelectorAll<HTMLButtonElement>('[data-er]').forEach((b) => {
        b.addEventListener('click', () => {
          this.eraserRadius = Number(b.dataset.er);
          this.renderPopover();
        });
      });
      const slider = panel.querySelector<HTMLInputElement>('.slide-clear-input');
      slider?.addEventListener('change', () => {
        if (Number(slider.value) >= 90) {
          this.store.clearActivePageInk();
          this.closePopover();
        } else {
          slider.value = '0';
        }
      });
    } else if (this.popover === 'shapes') {
      const shapes: { id: ShapeKind; label: string }[] = [
        { id: 'line', label: '╱ Line' },
        { id: 'arrow', label: '↗ Arrow' },
        { id: 'rect', label: '▭ Rect' },
        { id: 'ellipse', label: '◯ Circle' },
        { id: 'triangle', label: '△ Triangle' },
      ];
      panel.innerHTML = `
        <p class="popover-section-title">${t(L, 'shapes')}</p>
        <div class="chip-grid">
          ${shapes
            .map(
              (s) => `
            <button class="action-chip ${this.shapeKind === s.id ? 'selected' : ''}" data-shape="${s.id}">${s.label}</button>
          `,
            )
            .join('')}
        </div>
      `;
      panel.querySelectorAll<HTMLButtonElement>('[data-shape]').forEach((b) => {
        b.addEventListener('click', () => {
          this.shapeKind = b.dataset.shape as ShapeKind;
          this.closePopover();
        });
      });
    } else if (this.popover === 'tools') {
      panel.innerHTML = `
        <p class="popover-section-title">${t(L, 'splitBoard')}</p>
        <div class="chip-grid" style="margin-bottom:14px;">
          <button class="action-chip ${this.splitCount === 1 ? 'selected' : ''}" data-split="1">▭ ${t(L, 'splitOff')}</button>
          <button class="action-chip ${this.splitCount === 2 ? 'selected' : ''}" data-split="2">◫ ${t(L, 'split2')}</button>
          <button class="action-chip ${this.splitCount === 3 ? 'selected' : ''}" data-split="3">⫿ ${t(L, 'split3')}</button>
        </div>

        <p class="popover-section-title">${t(L, 'magicBox')}</p>
        <div class="chip-grid">
          <button class="action-chip ${this.instruments.ruler ? 'selected' : ''}" data-inst="ruler">📏 ${t(L, 'ruler')}</button>
          <button class="action-chip ${this.instruments.protractor ? 'selected' : ''}" data-inst="protractor">📐 ${t(L, 'protractor')}</button>
          <button class="action-chip ${this.instruments.compass ? 'selected' : ''}" data-inst="compass">🧭 ${t(L, 'compass')}</button>
          <button class="action-chip" data-inst="timer">⏱ ${t(L, 'timer')}</button>
          <button class="action-chip" data-inst="random">🎲 ${t(L, 'randomPicker')}</button>
          <button class="action-chip ${this.instruments.spotlight ? 'selected' : ''}" data-inst="spotlight">🔦 ${t(L, 'spotlight')}</button>
          <button class="action-chip ${this.instruments.curtainY !== null ? 'selected' : ''}" data-inst="curtain">🎭 ${t(L, 'curtain')}</button>
        </div>
      `;

      panel.querySelectorAll<HTMLButtonElement>('[data-split]').forEach((b) => {
        b.addEventListener('click', () => {
          this.splitCount = Number(b.dataset.split) as SplitCount;
          this.viewport = { panX: 0, panY: 0, scale: 1 };
          this.closePopover();
          this.renderBoard();
          this.renderLiveLayer();
          this.renderUiShell();
        });
      });

      panel.querySelectorAll<HTMLButtonElement>('[data-inst]').forEach((b) => {
        b.addEventListener('click', () => {
          const kind = b.dataset.inst!;
          const cx = window.innerWidth * 0.5;
          const cy = window.innerHeight * 0.48;
          if (kind === 'ruler') {
            this.instruments.ruler = this.instruments.ruler
              ? null
              : { x: cx, y: cy, length: 520, thickness: 64, angleRad: 0 };
            this.tool = 'pen';
          } else if (kind === 'protractor') {
            this.instruments.protractor = this.instruments.protractor
              ? null
              : { x: cx, y: cy + 60, radius: 210, angleRad: 0, rayAngleDeg: 45 };
          } else if (kind === 'compass') {
            this.instruments.compass = this.instruments.compass
              ? null
              : { cx, cy, radius: 150, angleRad: 0 };
          } else if (kind === 'timer') {
            mountClassroomTimerWidget(this.rootEl, this.lang);
          } else if (kind === 'random') {
            mountRandomStudentWidget(this.rootEl, this.lang);
          } else if (kind === 'spotlight') {
            this.instruments.spotlight = this.instruments.spotlight
              ? null
              : { x: cx, y: cy, r: 170 };
          } else if (kind === 'curtain') {
            this.instruments.curtainY = this.instruments.curtainY !== null ? null : 180;
          }
          this.closePopover();
          this.renderLiveLayer();
          this.renderUiShell();
        });
      });
    } else if (this.popover === 'notebook') {
      panel.classList.add('notebook-popover');
      const page = this.store.activePage;
      const themes: { id: BackgroundTheme; label: string; color: string }[] = [
        { id: 'chalk-green', label: t(L, 'bgChalkGreen'), color: '#1B3B2B' },
        { id: 'chalk-dark', label: t(L, 'bgChalkDark'), color: '#181A20' },
        { id: 'notebook-white', label: t(L, 'bgNotebookWhite'), color: '#FCFDFF' },
        { id: 'paper-warm', label: t(L, 'bgPaperWarm'), color: '#FAF7F0' },
        { id: 'white', label: t(L, 'bgWhite'), color: '#FFFFFF' },
      ];
      const grids: { id: GridPattern; label: string }[] = [
        { id: 'none', label: t(L, 'gridNone') },
        { id: 'primary-slanted', label: t(L, 'gridPrimarySlant') },
        { id: 'primary-slanted-60', label: t(L, 'gridPrimarySlant60') },
        { id: 'primary-type2', label: t(L, 'gridPrimaryType2') },
        { id: 'ruled', label: t(L, 'gridRuled') },
        { id: 'grid-large', label: t(L, 'gridLarge') },
        { id: 'grid', label: t(L, 'gridSquare') },
        { id: 'english-4line', label: t(L, 'gridEnglish') },
        { id: 'music-staff', label: t(L, 'gridMusic') },
        { id: 'dots', label: t(L, 'gridDots') },
        { id: 'axes', label: t(L, 'gridAxes') },
      ];
      const templates: { id: PrimaryTemplateId; icon: string; label: string }[] = [
        { id: 'number-line-10', icon: '📏', label: t(L, 'tplNumLine10') },
        { id: 'number-line-20', icon: '📏', label: t(L, 'tplNumLine20') },
        { id: 'number-house', icon: '🏠', label: t(L, 'tplNumHouse') },
        { id: 'analog-clock', icon: '🕒', label: t(L, 'tplClock') },
        { id: 'columns-2', icon: '◫', label: t(L, 'tplCols2') },
        { id: 'columns-3', icon: '⫿', label: t(L, 'tplCols3') },
        { id: 'venn-2', icon: '⚭', label: t(L, 'tplVenn') },
      ];
      const hasTemplate = page.elements.some((el) => el.id.startsWith('tpl-'));

      panel.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
          <p class="popover-section-title" style="margin:0;">${t(L, 'backgrounds')}</p>
          <div style="display:flex;gap:6px;">
            <button class="action-chip ${page.showMargin ? 'selected' : ''}" style="min-height:34px;padding:4px 10px;font-size:12px;" data-opt="margin">
              📕 ${t(L, 'toggleMargin')}
            </button>
            <button class="action-chip ${page.boldLines ? 'selected' : ''}" style="min-height:34px;padding:4px 10px;font-size:12px;" data-opt="bold">
              🔆 ${t(L, 'toggleBoldLines')}
            </button>
          </div>
        </div>

        <div class="chip-grid" style="margin-bottom:12px;">
          ${themes
            .map(
              (th) => `
            <button class="action-chip ${page.background === th.id ? 'selected' : ''}" data-bg="${th.id}" style="min-height:38px;padding:6px 11px;">
              <span style="width:16px;height:16px;border-radius:4px;background:${th.color};border:1px solid rgba(255,255,255,0.35);"></span>
              ${th.label}
            </button>
          `,
            )
            .join('')}
        </div>

        <div class="notebook-card-grid">
          ${grids
            .map(
              (g) => `
            <button class="notebook-card ${page.pattern === g.id ? 'selected' : ''}" data-grid="${g.id}">
              ${getPatternPreviewSvg(g.id)}
              <span class="notebook-card-label">${g.label}</span>
            </button>
          `,
            )
            .join('')}
        </div>

        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
          <p class="popover-section-title" style="margin:0;">${t(L, 'primaryTemplates')}</p>
          ${
            hasTemplate
              ? `<button class="action-chip" style="min-height:32px;padding:3px 10px;font-size:11.5px;color:#fca5a5;" data-clear-tpl>✕ ${t(L, 'clearTemplatesBtn')}</button>`
              : ''
          }
        </div>
        <div class="chip-grid">
          ${templates
            .map(
              (tp) => `
            <button class="action-chip" style="min-height:38px;padding:6px 11px;font-size:12.5px;" data-tpl="${tp.id}">
              ${tp.icon} ${tp.label}
            </button>
          `,
            )
            .join('')}
        </div>
      `;

      panel.querySelectorAll<HTMLButtonElement>('[data-bg]').forEach((b) => {
        b.addEventListener('click', () => {
          const nextBg = b.dataset.bg as BackgroundTheme;
          if (!isDarkTheme(nextBg) && this.penColor === '#FFFFFF') {
            this.penColor = nextBg === 'notebook-white' ? '#1D4ED8' : '#1E293B';
          } else if (
            isDarkTheme(nextBg) &&
            (this.penColor === '#1E293B' || this.penColor === '#1D4ED8')
          ) {
            this.penColor = '#FFFFFF';
          }
          this.store.setBackground(nextBg);
          this.renderUiShell();
        });
      });

      panel.querySelectorAll<HTMLButtonElement>('[data-grid]').forEach((b) => {
        b.addEventListener('click', () => {
          this.store.setPattern(b.dataset.grid as GridPattern);
          this.renderPopover();
        });
      });

      panel.querySelector('[data-opt="margin"]')?.addEventListener('click', () => {
        this.store.setNotebookOptions(!page.showMargin, Boolean(page.boldLines));
        this.renderPopover();
      });
      panel.querySelector('[data-opt="bold"]')?.addEventListener('click', () => {
        this.store.setNotebookOptions(Boolean(page.showMargin), !page.boldLines);
        this.renderPopover();
      });

      panel.querySelectorAll<HTMLButtonElement>('[data-tpl]').forEach((b) => {
        b.addEventListener('click', async () => {
          const tplId = b.dataset.tpl as PrimaryTemplateId;
          this.closePopover();
          const el = await createPrimaryTemplateElement(
            tplId,
            isDarkTheme(this.store.activePage.background),
            window.innerWidth,
            window.innerHeight,
          );
          // Replace existing primary template on current page if present, else add
          const withoutOldTpl = this.store.activePage.elements.filter(
            (item) => !item.id.startsWith('tpl-'),
          );
          this.store.beginTransaction();
          this.store.updateElementsLive([...withoutOldTpl, el]);
          this.store.commitTransaction();
          this.tool = 'pen';
          this.renderUiShell();
        });
      });

      panel.querySelector('[data-clear-tpl]')?.addEventListener('click', () => {
        const filtered = this.store.activePage.elements.filter(
          (item) => !item.id.startsWith('tpl-'),
        );
        this.store.beginTransaction();
        this.store.updateElementsLive(filtered);
        this.store.commitTransaction();
        this.renderPopover();
      });
    } else if (this.popover === 'menu') {
      const ls = this.licenseState;
      const savedKey = this.policyLicenseKey || localStorage.getItem('opennote_license_key') || '';
      const isWarningStatus =
        ls.kind === 'org-evaluation-expired' ||
        ls.kind === 'expired-license' ||
        ls.kind === 'revoked-license';
      const isOverLimit =
        ls.kind === 'licensed' &&
        ls.onlineStatus?.status === 'over_limit' &&
        typeof ls.onlineStatus.activeBoards === 'number' &&
        typeof ls.onlineStatus.maxBoards === 'number';

      let licenseSubText = t(L, 'licensePersonalFree');
      if (ls.kind === 'licensed' && ls.payload) {
        const expText = ls.payload.expiresAt ?? t(L, 'licenseLifetime');
        licenseSubText = `✓ ${ls.payload.org} (${expText})`;
      } else if (ls.kind === 'org-evaluation') {
        licenseSubText = t(L, 'licenseEvalDays').replace('{n}', String(ls.evalDaysRemaining));
      } else if (ls.kind === 'org-evaluation-expired') {
        licenseSubText = `⚠ ${t(L, 'licenseOrgRequired')}`;
      } else if (ls.kind === 'expired-license' && ls.payload) {
        licenseSubText = `⚠ ${t(L, 'licenseExpired')} (${ls.payload.org})`;
      } else if (ls.kind === 'revoked-license' && ls.payload) {
        licenseSubText = `⛔ ${t(L, 'licenseRevoked')} (${ls.payload.org})`;
      }

      panel.innerHTML = `
        <div class="on-brand-banner" style="justify-content:space-between;">
          <div style="display:flex;align-items:center;gap:10px;">
            <img src="/opennote-mark.svg" alt="OpenNote" style="width:38px;height:38px;border-radius:10px;" />
            <div>
              <p class="on-brand-title">OpenNote Smartboard</p>
              <div class="on-brand-sub" style="${isWarningStatus ? 'color:#fbbf24;' : ''}">${licenseSubText}</div>
            </div>
          </div>
          <button class="action-chip" data-license style="min-height:32px;padding:4px 10px;font-size:11px;">
            🔑 ${ls.kind === 'licensed' ? 'Licensed' : 'License'}
          </button>
        </div>

        ${
          isWarningStatus
            ? `
          <div style="margin-bottom:10px;padding:8px 10px;border-radius:10px;background:rgba(251,191,36,0.14);border:1px solid rgba(251,191,36,0.45);font-size:11.5px;color:#fde68a;display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <span>${ls.kind === 'revoked-license' ? t(L, 'licenseRevoked') : `${ls.domainName ? `${ls.domainName} • ` : ''}${t(L, 'licenseOrgRequired')}`}</span>
            <a href="https://jauysh.github.io/opennote/#pricing" target="_blank" rel="noopener" style="color:#ffd600;font-weight:800;white-space:nowrap;">Pricing ↗</a>
          </div>`
            : isOverLimit
              ? `
          <div style="margin-bottom:10px;padding:8px 10px;border-radius:10px;background:rgba(251,191,36,0.12);border:1px solid rgba(251,191,36,0.38);font-size:11.5px;color:#fde68a;display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <span>⚠ ${t(L, 'licenseOverLimit').replace('{a}', String(ls.onlineStatus!.activeBoards)).replace('{m}', String(ls.onlineStatus!.maxBoards))}</span>
            <a href="https://jauysh.github.io/opennote/#pricing" target="_blank" rel="noopener" style="color:#ffd600;font-weight:800;white-space:nowrap;">Upgrade ↗</a>
          </div>`
              : ''
        }

        ${
          this.editingLicenseInline
            ? `
          <div style="margin-bottom:12px;">
            <div style="display:flex;gap:6px;">
              <input type="text" data-lic-input value="${savedKey.replace(/"/g, '&quot;')}" placeholder="${t(L, 'licenseKeyPlaceholder')}"
                style="flex:1;padding:8px 10px;border-radius:9px;border:1.5px solid var(--on-gold);background:rgba(0,20,45,0.9);color:#fff;font-size:12px;outline:none;" />
              <button class="action-chip selected" data-lic-save style="min-height:36px;padding:4px 12px;">✓</button>
            </div>
            ${this.licenseErrorMsg ? `<div style="margin-top:6px;color:#fca5a5;font-size:11.5px;font-weight:700;">${this.licenseErrorMsg}</div>` : ''}
          </div>`
            : ''
        }

        <div class="lang-bar">
          ${(['ro', 'ru', 'en', 'tr'] as LanguageCode[])
            .map(
              (code) => `
            <button class="lang-btn ${this.lang === code ? 'selected' : ''}" data-lang="${code}">
              ${code.toUpperCase()}
            </button>
          `,
            )
            .join('')}
        </div>

        <div class="chip-grid" style="margin-bottom:12px;">
          <button class="action-chip" data-file="import-pdf">📄 ${t(L, 'importPdf')}</button>
          <button class="action-chip" data-file="export-pdf">💾 ${t(L, 'exportPdf')}</button>
          <button class="action-chip" data-file="save-onode">📦 ${t(L, 'saveLesson')}</button>
          <button class="action-chip" data-file="open-onode">📂 ${t(L, 'openLesson')}</button>
          <button class="action-chip" data-file="open-guide">❓ ${t(L, 'guideBtn')}</button>
          <button class="action-chip ${this.pendingUpdate ? 'selected' : ''}" data-file="check-update">
            🔄 ${this.pendingUpdate ? `${t(L, 'updateReady')} (v${this.pendingUpdate.version})` : t(L, 'checkUpdates')}
          </button>
        </div>

        <div style="display:flex;gap:8px;padding-top:11px;border-top:1px solid rgba(200,216,236,0.2);">
          <button class="action-chip ${this.confirmingNewLesson ? 'selected' : ''}" data-file="new-lesson" style="flex:1;justify-content:center;">
            🆕 ${this.confirmingNewLesson ? t(L, 'newLessonConfirm') : t(L, 'newLesson')}
          </button>
          <button class="action-chip danger-chip" data-file="exit-app" style="flex:1;justify-content:center;">
            <span style="display:inline-flex;width:16px;height:16px;">${ICONS.power}</span>
            ${t(L, 'exitApp')}
          </button>
        </div>
      `;

      panel.querySelectorAll<HTMLButtonElement>('[data-lang]').forEach((b) => {
        b.addEventListener('click', () => {
          this.lang = b.dataset.lang as LanguageCode;
          localStorage.setItem('opennote_lang', this.lang);
          localStorage.setItem('opennode_lang', this.lang);
          this.renderUiShell();
          this.renderLiveLayer();
        });
      });

      panel.querySelector('[data-license]')?.addEventListener('click', () => {
        this.editingLicenseInline = !this.editingLicenseInline;
        this.licenseErrorMsg = '';
        this.renderPopover();
        panel.querySelector<HTMLInputElement>('[data-lic-input]')?.focus();
      });

      panel.querySelector('[data-lic-save]')?.addEventListener('click', async () => {
        const entered = (panel.querySelector<HTMLInputElement>('[data-lic-input]')?.value ?? '').trim();
        if (!entered) {
          localStorage.removeItem('opennote_license_key');
          this.licenseErrorMsg = '';
          this.editingLicenseInline = false;
          await this.refreshLicenseState();
          this.renderPopover();
          return;
        }
        const verified = await verifyLicenseKey(entered);
        if (!verified) {
          this.licenseErrorMsg = t(L, 'licenseInvalidKey');
          this.renderPopover();
          return;
        }
        localStorage.setItem('opennote_license_key', entered);
        this.licenseErrorMsg = '';
        this.editingLicenseInline = false;
        await this.refreshLicenseState();
        this.showToast(`✓ ${t(L, 'licenseActivated')} ${verified.org}`);
        this.renderPopover();
      });

      panel.querySelector('[data-file="import-pdf"]')?.addEventListener('click', () => {
        this.closePopover();
        this.pickAndImportPdf();
      });
      panel.querySelector('[data-file="export-pdf"]')?.addEventListener('click', () => {
        this.closePopover();
        void this.exportPdfDirect();
      });
      panel.querySelector('[data-file="save-onode"]')?.addEventListener('click', () => {
        this.closePopover();
        triggerBrowserDownload(
          serializePortableDocument(this.store.doc),
          `${this.store.doc.title}.onote`,
          'application/json',
        );
      });
      panel.querySelector('[data-file="open-onode"]')?.addEventListener('click', () => {
        this.closePopover();
        this.pickAndOpenOnode();
      });
      panel.querySelector('[data-file="open-guide"]')?.addEventListener('click', () => {
        this.closePopover();
        openTeacherGuideModal(
          this.rootEl,
          this.lang,
          (nextLang) => {
            this.lang = nextLang;
            localStorage.setItem('opennote_lang', nextLang);
            localStorage.setItem('opennode_lang', nextLang);
            this.renderUiShell();
            this.renderLiveLayer();
          },
          (action) => void this.runGuideQuickAction(action),
        );
      });
      panel.querySelector('[data-file="check-update"]')?.addEventListener('click', () => {
        this.closePopover();
        if (this.pendingUpdate) {
          void this.promptAndInstallUpdate();
        } else {
          void this.checkForUpdates(true);
        }
      });
      panel.querySelector('[data-file="new-lesson"]')?.addEventListener('click', () => {
        const hasAnyContent =
          this.store.doc.pages.length > 1 || this.store.doc.pages[0].elements.length > 0;
        if (hasAnyContent && !this.confirmingNewLesson) {
          this.confirmingNewLesson = true;
          this.renderPopover();
          return;
        }
        void this.startNewLesson();
      });
      panel.querySelector('[data-file="exit-app"]')?.addEventListener('click', () => {
        this.closePopover();
        void this.quitApplicationGracefully();
      });
    } else if (this.popover === 'pages') {
      panel.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
          <span class="popover-section-title" style="margin:0;">Pages (${this.store.doc.pages.length})</span>
          <button class="action-chip" data-del-page style="min-height:36px;color:#fca5a5;">🗑 ${t(L, 'deletePage')}</button>
        </div>
        <div class="chip-grid">
          ${this.store.doc.pages
            .map(
              (_, i) => `
            <button class="action-chip ${i === this.store.doc.activePageIndex ? 'selected' : ''}" data-goto="${i}">
              #${i + 1}
            </button>
          `,
            )
            .join('')}
        </div>
      `;
      panel.querySelectorAll<HTMLButtonElement>('[data-goto]').forEach((b) => {
        b.addEventListener('click', () => {
          this.viewport = { panX: 0, panY: 0, scale: 1 };
          this.store.goToPage(Number(b.dataset.goto));
          this.closePopover();
        });
      });
      panel.querySelector('[data-del-page]')?.addEventListener('click', () => {
        this.store.deletePage();
        this.closePopover();
      });
    }

    this.rootEl.appendChild(panel);
    this.popoverEl = panel;
  }

  private async runGuideQuickAction(action: GuideQuickAction): Promise<void> {
    if (action === 'try-primary-slant') {
      this.penColor = '#1D4ED8';
      this.store.setBackground('notebook-white', 'primary-slanted');
      this.store.setNotebookOptions(true, true);
    } else if (action === 'try-large-grid') {
      this.penColor = '#1D4ED8';
      this.store.setBackground('notebook-white', 'grid-large');
      this.store.setNotebookOptions(true, true);
    } else if (action === 'try-clock') {
      const el = await createPrimaryTemplateElement(
        'analog-clock',
        isDarkTheme(this.store.activePage.background),
        window.innerWidth,
        window.innerHeight,
      );
      const withoutOldTpl = this.store.activePage.elements.filter((i) => !i.id.startsWith('tpl-'));
      this.store.beginTransaction();
      this.store.updateElementsLive([...withoutOldTpl, el]);
      this.store.commitTransaction();
    } else if (action === 'try-split-2') {
      this.splitCount = 2;
      this.viewport = { panX: 0, panY: 0, scale: 1 };
      this.renderBoard();
      this.renderLiveLayer();
      this.renderUiShell();
    } else if (action === 'try-ruler') {
      this.instruments.ruler = {
        x: window.innerWidth * 0.5,
        y: window.innerHeight * 0.5,
        length: 520,
        thickness: 64,
        angleRad: 0,
      };
      this.tool = 'pen';
      this.renderLiveLayer();
      this.renderUiShell();
    } else if (action === 'open-classroom') {
      openClassroomModal(
        this.rootEl,
        this.store.doc,
        this.lang,
        this.classroomSession,
        (m) => this.showToast(m),
        this.licenseState.showPdfEvalFooter ? PDF_EVAL_FOOTER_TEXT : undefined,
      );
    }
  }

  private async checkForUpdates(manual: boolean): Promise<void> {
    if (!isTauriRuntime()) return;
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const cmd = manual ? 'check_app_update' : 'stage_app_update';
      const info = await invoke<{
        current_version: string;
        latest_version: string;
        download_url: string | null;
        sha256_url: string | null;
        release_url: string;
        staged: boolean;
      }>(cmd);

      if (isNewerSemver(info.current_version, info.latest_version) && info.download_url) {
        this.pendingUpdate = {
          version: info.latest_version,
          downloadUrl: info.download_url,
          sha256Url: info.sha256_url ?? null,
          staged: Boolean(info.staged),
        };
        if (manual) {
          this.updateDismissed = false;
          this.renderUiShell();
          await this.promptAndInstallUpdate();
        }
        // In background (manual === false): NO popup or button needed — update installs automatically on exit or 15-min idle break!
      } else if (manual) {
        this.showToast(t(this.lang, 'upToDateMsg'));
      }
    } catch (err) {
      if (manual) {
        this.showToast(String(err));
      }
    }
  }

  private async tryIdleAutoUpdate(): Promise<void> {
    if (!isTauriRuntime() || !this.pendingUpdate?.staged) return;
    if (this.pointers.size > 0) return;
    const idleMs = Date.now() - this.lastInteractionAt;
    if (idleMs < 15 * 60 * 1000) return;

    try {
      await saveCrashSafeAutosave(this.store.doc);
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('apply_staged_update', { relaunch: true });
    } catch {
      // Will retry on close or next idle interval
    }
  }

  private async promptAndInstallUpdate(): Promise<void> {
    if (!this.pendingUpdate || !isTauriRuntime()) return;
    const ok = window.confirm(
      `${t(this.lang, 'updateConfirmPrompt')}\n\nv${this.pendingUpdate.version}`,
    );
    if (!ok) {
      this.updateDismissed = true;
      this.renderUiShell();
      return;
    }
    try {
      await saveCrashSafeAutosave(this.store.doc);
      this.showToast(t(this.lang, 'updatingMsg'));
      const { invoke } = await import('@tauri-apps/api/core');
      if (this.pendingUpdate.staged) {
        await invoke('apply_staged_update', { relaunch: true });
      } else {
        await invoke('install_app_update', {
          downloadUrl: this.pendingUpdate.downloadUrl,
          sha256Url: this.pendingUpdate.sha256Url,
        });
      }
    } catch (err) {
      this.showToast(String(err));
    }
  }

  private openTouchPdfRangeModal(totalPages: number): Promise<number[] | null> {
    return new Promise((resolve) => {
      const L = this.lang;
      const backdrop = document.createElement('div');
      backdrop.className = 'modal-backdrop';

      let startPage = 1;
      let endPage = Math.min(12, totalPages);

      const presets: { label: string; spec: string }[] = [];
      for (let s = 1; s <= Math.min(totalPages, 40); s += 10) {
        const e = Math.min(totalPages, s + 9);
        presets.push({ label: `${s}–${e}`, spec: `${s}-${e}` });
      }
      presets.push({
        label: `${t(L, 'pdfImportAll')} (1–${Math.min(80, totalPages)})`,
        spec: `1-${Math.min(80, totalPages)}`,
      });

      const finish = (pages: number[] | null) => {
        backdrop.remove();
        resolve(pages);
      };

      const renderCard = () => {
        const count = Math.min(80, Math.max(1, endPage - startPage + 1));
        backdrop.innerHTML = `
          <div class="modal-card" style="max-width:440px;">
            <div class="modal-header">
              <h3 class="modal-title">📄 ${t(L, 'pdfSelectPages').replace('{n}', String(totalPages))}</h3>
              <button type="button" class="close-icon-btn" data-pdf-cancel>✕</button>
            </div>
            <div class="chip-grid" style="margin-bottom:14px;">
              ${presets
                .map(
                  (p) =>
                    `<button type="button" class="action-chip" data-preset="${p.spec}">${p.label}</button>`,
                )
                .join('')}
            </div>
            <div class="pdf-stepper-row">
              <button type="button" class="pdf-step-btn" data-st="-10">-10</button>
              <button type="button" class="pdf-step-btn" data-st="-1">-1</button>
              <span class="pdf-step-val">${startPage}</span>
              <button type="button" class="pdf-step-btn" data-st="1">+1</button>
              <button type="button" class="pdf-step-btn" data-st="10">+10</button>
            </div>
            <div class="pdf-stepper-row" style="margin-bottom:12px;">
              <button type="button" class="pdf-step-btn" data-en="-10">-10</button>
              <button type="button" class="pdf-step-btn" data-en="-1">-1</button>
              <span class="pdf-step-val">${endPage}</span>
              <button type="button" class="pdf-step-btn" data-en="1">+1</button>
              <button type="button" class="pdf-step-btn" data-en="10">+10</button>
            </div>
            <button type="button" class="primary-cta-btn" data-pdf-ok>
              ${t(L, 'pdfImportBtn')} (${startPage}–${Math.min(endPage, startPage + 79)} • ${count})
            </button>
          </div>
        `;

        backdrop.querySelector('[data-pdf-cancel]')?.addEventListener('click', () => finish(null));
        backdrop.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => {
          b.addEventListener('click', () => {
            finish(parsePdfPageRange(b.dataset.preset!, totalPages, 80));
          });
        });
        backdrop.querySelectorAll<HTMLButtonElement>('[data-st]').forEach((b) => {
          b.addEventListener('click', () => {
            const d = Number(b.dataset.st);
            startPage = Math.max(1, Math.min(totalPages, startPage + d));
            if (endPage < startPage) endPage = Math.min(totalPages, startPage + 9);
            renderCard();
          });
        });
        backdrop.querySelectorAll<HTMLButtonElement>('[data-en]').forEach((b) => {
          b.addEventListener('click', () => {
            const d = Number(b.dataset.en);
            endPage = Math.max(startPage, Math.min(totalPages, endPage + d));
            renderCard();
          });
        });
        backdrop.querySelector('[data-pdf-ok]')?.addEventListener('click', () => {
          finish(parsePdfPageRange(`${startPage}-${endPage}`, totalPages, 80));
        });
      };

      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) finish(null);
      });
      renderCard();
      this.rootEl.appendChild(backdrop);
    });
  }

  private pickAndImportPdf(): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/pdf';
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return;
      const buf = await file.arrayBuffer();
      const totalPages = await getPdfPageCount(buf);
      let chosenPages: number[] | undefined;
      if (totalPages > 8) {
        const picked = await this.openTouchPdfRangeModal(totalPages);
        if (!picked) return;
        chosenPages = picked;
      }

      const slides = await importPdfPagesAsImages(
        buf,
        window.innerWidth,
        window.innerHeight,
        80,
        chosenPages,
      );
      for (const img of slides) {
        const idx = this.store.insertPageWithElements([img], 'white');
        this.store.doc.pages[idx].pattern = 'none';
        this.store.doc.pages[idx].showMargin = false;
      }
    });
    input.click();
  }

  private async exportPdfDirect(): Promise<void> {
    const bytes = await exportDocumentToPdfBytes(this.store.doc, {
      printFriendlyWhite: false,
      evaluationNotice: this.licenseState.showPdfEvalFooter ? PDF_EVAL_FOOTER_TEXT : undefined,
    });
    triggerBrowserDownload(bytes, `${this.store.doc.title}.pdf`, 'application/pdf');
  }

  private pickAndOpenOnode(): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.onote,.onode,application/json';
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return;
      const raw = await file.text();
      const loaded = BoardStore.deserialize(raw);
      this.store.loadDocument(loaded.doc);
    });
    input.click();
  }
}

const appTarget = document.getElementById('app');
if (appTarget) {
  void new OpenNoteApp().mount(appTarget);
}
