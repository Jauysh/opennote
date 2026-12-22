<div align="center">
  <img src="public/opennote-mark.svg" alt="OpenNote Smartboard Logo" width="108" height="108" />

  # OpenNote — Ultra-Lightweight Smartboard & Live PDF Annotation Suite (`2.3 MB`)

  **The fast, zero-bloat replacement for heavy classroom smartboard software (`EasiNote 5 / Note 5`, `Note 3`, `Bytello Note`, `SMART Notebook`, `Promethean ActivInspire`, `OpenBoard`, `Epic Pen`).**

  Built with **Rust (Tauri v2) + HTML5 Canvas** by **[Jauysh](https://github.com/Jauysh)** — engineered to run at `60 FPS` even on **`4 GB RAM` classroom OPS modules**, **`Windows 10 IoT Enterprise LTSC`**, and **`Windows 10 / 11 x64`** (`Legacy BIOS/MBR` & `UEFI`).

  [![Download Windows x64 .exe](https://img.shields.io/badge/Download_Windows_x64-.exe_(2.37_MB)-13794B?style=for-the-badge&logo=windows)](https://github.com/Jauysh/opennote/releases/latest/download/OpenNote-x64-setup.exe)
  [![Download Enterprise .msi](https://img.shields.io/badge/Enterprise_GPO-.msi_(3.1_MB)-002B5B?style=for-the-badge&logo=windows)](https://github.com/Jauysh/opennote/releases/latest/download/OpenNote-x64.msi)
  [![Official Website](https://img.shields.io/badge/Website-opennote.niaz.kz-D97706?style=for-the-badge)](https://opennote.niaz.kz/)
  [![School Proposal PDF](https://img.shields.io/badge/1--Page_Proposal-PDF_(EN/KZ/RU)-1E40AF?style=for-the-badge)](https://opennote.niaz.kz/proposal.html)
</div>

---

## Why Switch from Note 5 / OEM Smartboard Software to OpenNote?

Most interactive flat panels (`EMKOTECH`, `Seewo`, `Bytello`, `Newline`, `Hikvision`, `Vestel / FATİH`, `ViewSonic`, `Promethean`, `SMART`) ship with `600 MB – 1.2 GB` whiteboard suites that freeze `4 GB RAM` OPS computers, lag on first touch, shift ink when switching between cursor and pen, or demand cloud logins on shared classroom boards.

| Feature | **OpenNote** | **EasiNote 5 / Note 5** | **SMART Notebook** | **OpenBoard** | **Epic Pen** |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Installer Size** | **`2.3 MB`** | `550 – 900 MB` | `1.2+ GB` | `~75 MB` | `~45 MB` |
| **RAM Usage (`4 GB` OPS Friendly)** | **`~60 – 85 MB`** | `650 MB – 1.4 GB` | `900 MB+` | `~220 MB` | `~180 MB` |
| **Cold Launch Speed** | **`< 0.5 sec`** | `8 – 25 sec` | `15 – 30 sec` | `3 – 5 sec` | `~2 sec` |
| **Live Desktop Overlay (`0px` Shift Lock)** | **✅ Native Dual-Window** | ⚠️ Heavy / Freezes | ⚠️ Separate Helper | ⚠️ Captures Screen | ✅ Overlay Only |
| **Write Over Any External PDF (`Chrome`/`Adobe`) → Export Multi-Page PDF** | **✅ 1-Tap `📸 +Page` Deck** | ❌ Manual Screenshots | ❌ Proprietary Import | ❌ Internal Only | ❌ Single Screenshot |
| **IR Touch Palm / Fist Erase + Partial Vector Split Eraser** | **✅ Built-in (`60 FPS`)** | ✅ Built-in | ⚠️ Hardware-Locked | ❌ Whole/Pixel Only | ❌ Basic Eraser |
| **Primary School Notebooks (`65° Slant`, Double-Line, Large Grid, Music)** | **✅ 10 Rulings + 7 Templates** | ⚠️ Limited | ⚠️ Paid Add-ons | ❌ Basic Grid Only | ❌ None |
| **2–3 Student Split-Board + Magnetic Geometry Tools** | **✅ Built-in** | ✅ Built-in | ⚠️ Paid License | ⚠️ Basic Tools | ❌ None |
| **Shared-Board Google Classroom Privacy (`45-Min RAM Guard`)** | **✅ Automatic** | ❌ Stays Logged In | ❌ Stays Logged In | ❌ Manual | ❌ None |
| **Silent Auto-Update + AD GPO / MeshCentral `.exe` & `.msi`** | **✅ Native (`perMachine`)** | ❌ Intrusive Popups | ⚠️ Complex Admin Tool | ⚠️ Manual | ⚠️ Paid Tier |
| **Mandatory Cloud Login / Telemetry** | **❌ Zero (100% Offline)** | ⚠️ Account Prompts | ⚠️ Subscription Nag | ❌ Zero | ⚠️ Freemium Lock |

---

## Core Classroom Capabilities

1. **Eye-Friendly Chalkboard, 4K DirectInk & Primary School Notebooks (`Grades 1–12`):**
   - **4-Stage `DirectInk + Wet/Dry` 4K Engine:** dedicated `desynchronized` wet canvas (`pointerrawupdate` + `navigator.ink`) with `2160px` backing-store cap for zero-lag 60 FPS ink even on 4 GB RAM Intel UHD 620 OPS panels.
   - Dark-green chalkboard (`#1B3B2B`), matte black, warm paper, and crisp white school notebook (`#FCFDFF`) themes.
   - **10 exact 1:1 rulings:** 1st-Grade **65° Slanted Cursive (`Caiet Tip I / Косая линейка`)**, dense **60° Slanted Handwriting Grid**, 2nd-Grade **Double-Line (`Tip II`)**, **Large Math Grid (`1st Grade`)**, standard math grid, ruled, 4-line English, 5-line Music Staff, dot grid, and X/Y coordinate axes — with red margin & bold-line visibility toggles.
   - **7 locked 1-tap worksheets:** *Number House, Teaching Clock, Number Lines (`0–10`, `0–20`), 2/3 Columns, Venn Diagram* (palm-erasing student answers never erases the worksheet!).
2. **True Zero-Shift Live Desktop & External PDF Workflow:**
   - Open any PDF textbook, PowerPoint, Word doc, or browser video in **Chrome, Edge, or Adobe Reader**.
   - Switch effortlessly between **`Cursor`**, **1-tap color `Pen`**, **Analytic Partial `Eraser`**, and **`Snip`** with **`0px` coordinate lock** (`GWLP_HWNDPARENT`, movable `⋮⋮` floating pill dock).
   - Tap **`📸 +Page`** after solving each page to capture the clean PDF page + editable vector formulas into a lesson deck, then tap **`📄 PDF`** once at the end of class to export a crisp multi-page PDF straight to **Google Classroom**!
3. **Multi-Student Split-Board & Magnetic Geometry Box:**
   - Split 65"–86" panels into **2 or 3 isolated student columns** with independent color/eraser bars.
   - Magnetic straight-edge **Ruler** (pen automatically snaps to edge!), **Protractor**, **Compass**, **Classroom Timer**, **Random Student Picker**, **Spotlight**, and **Screen Curtain**.
   - Built-in **4-Language Interactive Teacher Guide (`RO / RU / EN / TR`)** + printable A4 sheet.

---

## Licensing (Free for Individuals / Transparent Pricing for Organizations)

OpenNote uses a **WinRAR-style Dual License** with **100% offline cryptographic license keys (`ON1.`)** — see [LICENSE.md](./LICENSE.md), **[Pricing Page](https://opennote.niaz.kz/#pricing)**, and **[1-Page Printable School Proposal (PDF)](https://opennote.niaz.kz/proposal.html)**:

| Tier | User Category | Pricing |
| :--- | :--- | :--- |
| **Personal** | Individuals, students & independent teachers on personal devices | **Free (Forever)** |
| **School Site** | 1 school campus / training center (up to 50 smartboards), 1 offline key via `policy.json`, invoice | **$199 / year** |
| **Network / Enterprise** | Multi-campus school networks & companies (up to 250 boards), central IT controls & LAN rollout | **$899 / year** |
| **Hardware OEM** | Smartboard manufacturers & OPS resellers pre-installing OpenNote on hardware | **$3–$8 / panel** |

*Organizations receive a **40-day uninterrupted evaluation** — OpenNote never locks teachers out of a live lesson or corrupts `.onote`/`.pdf` files. Request an invoice or OEM quote directly at **[opennote.niaz.kz/#pricing](https://opennote.niaz.kz/#pricing)** or email **`licensing@opennote.niaz.kz`**. Self-hosted Cloudflare Workers + D1 license server, Telegram admin bot, and Polar.sh/Resend webhook automation live in [`license-server/`](./license-server/README.md).*

---

## Silent Mass Deployment (Active Directory GPO / MeshCentral / Intune)

Install silently across 10 to 1,000+ Windows classroom smartboards (`C:\Program Files\OpenNote\OpenNote.exe` + `Public Desktop` shortcut + automatic background updates):

```powershell
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$exe = "$env:TEMP\OpenNote-x64-setup.exe"
Invoke-WebRequest -Uri "https://github.com/Jauysh/opennote/releases/latest/download/OpenNote-x64-setup.exe" -OutFile $exe -UseBasicParsing
Start-Process -FilePath $exe -ArgumentList "/S" -Wait
Remove-Item $exe -Force -ErrorAction SilentlyContinue
```

Full RMM & AD guide: **[docs/MESHCENTRAL_DEPLOYMENT.md](./docs/MESHCENTRAL_DEPLOYMENT.md)**

---

## Multilingual Overview (Русский • Қазақша • Türkçe • Română)

- **Русский (Лёгкая замена Note 5 / EasiNote 5 для интерактивных досок):** Ультралёгкая программа (`2.3 МБ`) для школьных интерактивных панелей (`EMKOTECH`, `Seewo`, `Newline`, `Hikvision` на `Windows 10/11` и `4 ГБ ОЗУ`). Не зависает, мгновенно запускается, поддерживает стирание ладонью, частичный векторный ластик, школьные тетради 1–4 классов (косая линейка `65°`, крупная клетка), рисование поверх любого PDF / PowerPoint со сбором многостраничного конспекта (`📸 +Слайд → PDF`), отправку в Google Classroom и тихую установку через AD GPO / MeshCentral.
- **Қазақша (Интерактивті смарт-тақталарға арналған жеңіл OpenNote бағдарламасы):** Ауыр әрі қатып қала беретін `Note 5 / EasiNote` бағдарламаларын алмастыратын өте жеңіл (`2.3 МБ`) тақта және экран үстіне жазу жүйесі. Алақанмен өшіру, жартылай векторлық өшіргіш, бастауыш сынып дәптерлері (қиғаш сызық, ірі торкөз), кез келген PDF/презентация үстінен конспект жинау (`📸 +Слайд → PDF`), Google Classroom интеграциясы және авто-жаңарту бар.
- **Türkçe (Akıllı Tahtalar İçin Hızlı Kalem ve PDF Üstüne Yazma Programı — Note 5 / Epic Pen Alternatifi):** `4 GB RAM` akıllı tahtalarda (`FATİH`, `EMKOTECH`, `Vestel`, `Seewo`) donmadan çalışan `2.3 MB` boyutunda interaktif tahta ve ekran kalemi yazılımı. Avuç içi silgi, kısmi vektörel silgi, ilkokul kılavuz çizgili defterler (`65°`), Chrome/Adobe üzerindeki PDF kitaplara yazıp tek tıkla çok sayfalı PDF ders notu kaydetme (`📸 +Sayfa`) ve Google Classroom desteği sunar.
- **Română (Program rapid pentru tablă interactivă școlară — Alternativă Note 5 / OpenBoard):** Aplicație ultra-ușoară (`2.3 MB`) pentru table interactive școlare (`Windows 10/11`, `4 GB RAM`). Include ștergere cu palma, radieră parțială precisă, liniaturi școlare (**Caiet Tip I oblic 65°**, Tip II, pătrățele mari, portativ), adnotare direct peste PDF/PowerPoint cu export PDF multipagină și integrare Google Classroom.

---

## Local Development & Moving to a New Computer (Windows / macOS)

### 1. Prerequisites
- **Node.js `20+` or `22 LTS`** (`npm` included)
- **Rust stable toolchain** via [rustup.rs](https://rustup.rs/) (on Windows, also install *Microsoft C++ Build Tools* & *WebView2 Runtime* — standard on Windows 10/11)

### 2. Clone & Run
```bash
git clone https://github.com/Jauysh/opennote.git
cd opennote
npm install
npm test              # Run 53 Vitest unit tests (engine, PDF, licensing, Worker)
npm run dev           # Launch browser canvas preview (http://localhost:1420)
npm run tauri dev     # Launch native Tauri v2 dual-window desktop app
npm run tauri build   # Build local release installer in src-tauri/target/release/bundle/
```

### 3. Automated Release Workflow (GitHub Actions CI/CD)
Pushing a `vX.Y.Z` tag automatically builds Windows `x64` `.exe` + `.msi`, generates `OpenNote-x64-setup.exe.sha256`, publishes the GitHub Release, and updates **[opennote.niaz.kz](https://opennote.niaz.kz/)** (GitHub Pages):
```bash
npm run version:set -- 1.2.1
npm test && npm run build
git add -A && git commit -m "release: v1.2.1"
git tag v1.2.1
git push origin main --tags
```
