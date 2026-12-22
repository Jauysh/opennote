# OpenNote — MeshCentral Silent Mass Deployment Guide

**STANDARD:** `ASD-STE100` (Simplified Technical Documentation)

Deploy or update **OpenNote** silently across 1 to 500+ Windows interactive smartboards (`Windows 10 / 11 x64`, including `Windows 10 IoT Enterprise LTSC`, both `Legacy BIOS/MBR` and `UEFI`) using **MeshCentral** without touching physical panels or interrupting classes.

---

## 1. Prerequisites Check

1. Target smartboards are **Online** in MeshCentral (Mesh Agent connected).
2. `Microsoft Edge WebView2 Runtime` is installed (already included on updated Windows 10/11 and IoT LTSC panels; if missing, the OpenNote NSIS bootstrapper downloads it automatically).
3. Outbound HTTPS (`443`) access to `github.com` and `objects.githubusercontent.com` (or use Method B for offline LAN deployment).

---

## 2. Method A — Direct 1-Shot PowerShell Rollout (Recommended)

### Step 1: Test on 1 Smartboard First
1. Open your **MeshCentral** web console.
2. Click one test smartboard → open the **Console** tab (or click **Run Commands**).
3. Select **PowerShell** (runs as `NT AUTHORITY\SYSTEM`), paste the script below, and click **Execute**:

```powershell
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$url = "https://github.com/Jauysh/opennote/releases/latest/download/OpenNote-x64-setup.exe"
$installer = "$env:TEMP\OpenNote-x64-setup.exe"

Invoke-WebRequest -Uri $url -OutFile $installer -UseBasicParsing
Start-Process -FilePath $installer -ArgumentList "/S" -Wait
Remove-Item $installer -Force -ErrorAction SilentlyContinue

if (Test-Path "$env:ProgramFiles\OpenNote\OpenNote.exe") {
    Write-Output "SUCCESS: OpenNote installed for all users + Public Desktop shortcut created."
} else {
    Write-Error "FAILED: OpenNote binary not found."
}
```

### Step 2: Roll Out to All Classroom Smartboards at Once
1. Go to **My Devices** in MeshCentral.
2. Check the boxes next to all target smartboards (or select the entire device group).
3. Click **Group Action** (bottom-left) → choose **Run Commands**.
4. Select **PowerShell**, paste the exact script above, and click **OK**.
5. Within **5–10 seconds** (`~2.3 MB` download), `OpenNote` appears on **`C:\Users\Public\Desktop\OpenNote.lnk`** and in the **Start Menu** for every teacher account on every board.

---

## 3. Optional: Fleet Policy (`policy.json`) & Autostart via MeshCentral

To pre-configure institutional license name, default UI language (`ro`, `ru`, `en`, `tr`), and default board theme (`chalk-green`, `chalk-dark`, `notebook-white`, `paper-warm`, `white`) across all classroom panels:

```powershell
$policyDir = "$env:ProgramData\OpenNote"
New-Item -ItemType Directory -Force -Path $policyDir | Out-Null
@'
{
  "licenseKey": "ON1.YOUR_SIGNED_LICENSE_KEY_HERE",
  "defaultLang": "ro",
  "defaultTheme": "chalk-green",
  "disableAutoUpdate": false
}
'@ | Set-Content -Path "$policyDir\policy.json" -Encoding UTF8

# Optional: Create All-Users Startup shortcut so OpenNote opens ready at boot
$WshShell = New-Object -ComObject WScript.Shell
$Shortcut = $WshShell.CreateShortcut("$env:ProgramData\Microsoft\Windows\Start Menu\Programs\Startup\OpenNote.lnk")
$Shortcut.TargetPath = "$env:ProgramFiles\OpenNote\OpenNote.exe"
$Shortcut.Save()
```

---

## 4. Method B — Offline / Internal LAN Server Rollout (Zero Internet Needed)

If classroom smartboards are isolated from the internet (VLAN / strict firewall):

1. Download `OpenNote-x64-setup.exe` once onto your internal HTTP file server (e.g. `http://files.lan:8080/OpenNote-x64-setup.exe`).
2. Replace `$url` in the PowerShell script above with your internal LAN URL — installation finishes in `< 2 seconds` over local Gigabit Ethernet.

---

## 5. Silent Uninstall (If Needed)

```powershell
$uninst = "$env:ProgramFiles\OpenNote\uninstall.exe"
if (Test-Path $uninst) { Start-Process -FilePath $uninst -ArgumentList "/S" -Wait }
```
