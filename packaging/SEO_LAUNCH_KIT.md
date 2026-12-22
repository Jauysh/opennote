# OpenNote — Search & Directory Launch Kit

Ready-to-paste metadata so teachers and school sysadmins searching for **Note 5 / EasiNote / SMART Notebook / Epic Pen / OpenBoard** alternatives find **OpenNote** immediately.

---

## 1. GitHub Repository "About" Settings (30 Seconds)

Open `https://github.com/Jauysh/opennote` → click the **⚙️ (Gear icon)** next to **About** (top-right):

- **Description:**
  `Ultra-lightweight (2.3 MB) interactive smartboard whiteboard & live PDF annotation suite for Windows classrooms — fast EasiNote 5 / Note 5, SMART Notebook, OpenBoard & Epic Pen alternative.`
- **Website:**
  `https://opennote.niaz.kz/`
- **Topics (paste separated by spaces):**
  `smartboard` `interactive-whiteboard` `whiteboard` `screen-annotation` `easinote` `openboard-alternative` `classroom` `education` `pdf-annotation` `windows-10-ltsc` `tauri` `rust`

### Enable GitHub Pages (1 Click)
1. Go to `https://github.com/Jauysh/opennote/settings/pages`
2. Under **Build and deployment → Source**, choose **GitHub Actions** (or **Deploy from a branch → `main` → `/docs`**).
3. Your landing site goes live at **`https://opennote.niaz.kz/`** (with `docs/CNAME`, `proposal.html`, `llms.txt`, and `llms-full.txt`).

---

## 2. AlternativeTo.net Listing (`#1` Google Ranking for "Note 5 Alternative")

Submit at `https://alternativeto.net/manage/add-item/`:

- **Name:** `OpenNote`
- **Official Website:** `https://opennote.niaz.kz/`
- **GitHub URL:** `https://github.com/Jauysh/opennote`
- **License:** `Free for Personal Use` (`Freemium / Commercial for Organizations`)
- **Platforms:** `Windows`
- **Short Description:**
  `Ultra-lightweight (2.3 MB) interactive smartboard whiteboard, primary school notebook, and 1-tap live PDF screen annotation app built in Rust. Runs smoothly on 4 GB RAM classroom panels without freezing.`
- **Mark as Alternative To:**
  `EasiNote` / `Bytello Note`, `SMART Notebook`, `Promethean ActivInspire`, `OpenBoard`, `Epic Pen`, `gInk`, `Microsoft Whiteboard`, `ViewSonic myViewBoard`.

---

## 3. Publish to Microsoft `winget` (`winget install Jauysh.OpenNote`)

Pre-validated v1.6.0 manifests are ready in [`packaging/winget/manifests/j/Jauysh/OpenNote/1.2.1/`](./winget/manifests/j/Jauysh/OpenNote/1.2.1/).

From any Windows machine, submit to `microsoft/winget-pkgs` in one command using Microsoft's official `wingetcreate` CLI:

```powershell
winget install Microsoft.WingetCreate
wingetcreate submit .\packaging\winget\manifests\j\Jauysh\OpenNote\1.2.1
```
*(Once merged by Microsoft's automated bot, OpenNote automatically appears on `winstall.app`, `winget.run`, and `UniGetUI`, and any IT admin can install it via `winget install Jauysh.OpenNote`).*
