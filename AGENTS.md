# AGENTS.md — OpenNote Architecture & Engineering Constraints

Project handoff guide for contributors and AI coding agents working in `opennote`.

## 1. Architecture Overview
- **Runtime:** **Tauri v2 (Rust)** + **TypeScript** + **HTML5 2D Canvas** (zero UI framework bloat).
- **Dual-Window Smartboard Engine:**
  - `main` (`index.html` → `src/main.ts`): Full-monitor chalkboard, notebook, PDF slide viewer, and transparent desktop annotation glass.
  - `dock` (`dock.html` → `src/dock.ts`): Always-on-top Win32 floating toolbar (`WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW`, owned via `GWLP_HWNDPARENT` so Windows never reorders `main` above `dock`, excluded from screenshots via `WDA_EXCLUDEFROMCAPTURE`).
- **Key Modules:**
  - `src/engine/`: `store.ts` (multi-page state & undo/redo), `renderer.ts` (4-stage DirectInk + Wet/Dry dual-canvas 4K renderer with `MAX_PHYSICAL_CANVAS_WIDTH = 2160`, offscreen ruling cache, frustum culling, LRU image cache), `geometry.ts` (analytic partial vector eraser), `notebooks.ts` (10 school rulings incl. 65°/60° cursive & 7 locked primary templates), `shapeSnap.ts` (hold-to-shape recognizer), `tools.ts` (IR palm erase, split-board, geometry tools).
  - `src/licensing/license.ts` & `scripts/keygen.mjs`: Offline **ECDSA P-256 (`SHA-256`, IEEE P1363)** `ON1.` license verification, 40-day AD/fleet evaluation, revocation/over-limit UI states, and `--offline` / Lifetime heartbeat bypass.
  - `src/storage/autosave.ts`: Binary asset store (`assets/*.bin` + `blob:` ObjectURLs) keeping `autosave.onote` ~10 KB while `serializePortableDocument` exports standalone `.onote` files.
  - `src/pdf/pdfService.ts`: Lazy-loaded `pdfjs-dist` (with touch textbook page-range picker) and vector `pdf-lib` exporter.
  - `src-tauri/src/lib.rs`: Async non-blocking Tauri commands (`spawn_blocking`), Win32 window pinning & custom pointer dock drag, GDI fast PNG capture, SHA-256 verified silent auto-updater, OAuth PKCE loopback, Win32 AD DNS domain detection, `C:\ProgramData\OpenNote\policy.json` loader, and weekly background `check_license_online` heartbeat with 30-day offline grace cache.
  - `license-server/`: Zero-cost Cloudflare Workers + D1 SQLite backend (`/api/heartbeat`, `/api/lead`, `/api/event`, `/webhook/polar`, `/webhook/paddle`, `/webhook/lemonsqueezy`, private Telegram Admin Bot `/issue /stats /metrics /leads /extend /revoke`, daily `0 7 * * *` renewal/upsell Cron, Resend email delivery). Real `database_id` stays in gitignored `license-server/wrangler.local.toml`.
  - `docs/`: Public GitHub Pages landing site (`https://opennote.niaz.kz/`, `CNAME`) with live interactive HTML5 Canvas smartboard demo, 5-language Lead modal, Polar.sh checkout links, 1-page printable B2B School Proposal (`proposal.html`), and SEO/AI files (`llms.txt`, `llms-full.txt`, `FAQPage` + `SoftwareApplication` JSON-LD, `robots.txt`, `sitemap.xml`).

## 2. Non-Negotiable Hardware & Classroom Constraints
1. **Speed & Ultra-Light Footprint:** Keep Windows NSIS installer `< 2.5 MB` (`opt-level = "s"`, `lto = true`, `strip = true`). Never add heavy JS UI frameworks or background daemons; exiting OpenNote must leave **`0 MB` RAM** on `4 GB` OPS smartboards.
2. **Zero-Shift Coordinate Lock (`0px`):** Never set `"maximized": true` or call `SetWindowRgn` on `main`. Always keep `main` pinned to exact monitor physical bounds via `pin_main_window_to_monitor`.
3. **High-DPI (`150% / 300%` = `1280×720` CSS Viewport) & Keyboardless Boards:**
   - All bottom docks, floating docks, popovers, and modals must fit cleanly inside a **`1280×720`** logical viewport without horizontal or vertical clipping.
   - **Never use `window.prompt()`** — physical keyboards are absent on Windows 10 IoT LTSC classroom panels; always provide touch-first UI controls.
4. **Public Repository Hygiene:** Keep this repository 100% generic for global users under the Dual License (`LICENSE.md`). Never commit private school/company IPs, internal hostnames, or credentials.

## 3. Verification & Release Checklist
1. `npm test` — all Vitest suites in `tests/` must pass.
2. `npm run build` — syncs `docs/index.html` version, typechecks (`tsc --noEmit`), and builds Vite bundles.
3. `cd src-tauri && cargo check` — verify zero Rust compiler warnings/errors.
4. Version bump: `npm run version:set -- X.Y.Z` → commit → `git tag vX.Y.Z` → `git push origin main --tags`.
