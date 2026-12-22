use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Read, Write};
use std::net::TcpListener;
#[cfg(target_os = "windows")]
use std::path::Path;
use std::path::PathBuf;
use std::process::Command;
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WindowEvent};

struct OverlayRuntimeState {
    mode: Mutex<String>,
    drag_origin: Mutex<(i32, i32)>,
}

struct StagedUpdateState {
    installer_path: Mutex<Option<PathBuf>>,
    version: Mutex<Option<String>>,
    applying: Mutex<bool>,
}

#[derive(Clone, Serialize)]
struct OverlayStatePayload {
    mode: String,
}

#[derive(Clone, Serialize)]
struct OverlayColorPayload {
    color: String,
}

#[derive(Clone, Serialize)]
struct DockBoundsPayload {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

#[derive(Serialize)]
pub struct GoogleTokenResponse {
    pub access_token: String,
    pub email: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct UpdateCheckInfo {
    pub current_version: String,
    pub latest_version: String,
    pub download_url: Option<String>,
    pub sha256_url: Option<String>,
    pub release_url: String,
    pub staged: bool,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FleetPolicy {
    pub default_lang: Option<String>,
    pub organization_name: Option<String>,
    pub license_key: Option<String>,
    pub license_server_url: Option<String>,
    pub default_theme: Option<String>,
    pub disable_auto_update: Option<bool>,
    pub disable_palm_erase: Option<bool>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeploymentContext {
    pub domain_name: Option<String>,
    pub has_fleet_policy: bool,
    pub first_seen_epoch_ms: u64,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineLicenseCheckResult {
    pub status: String,
    pub active_boards: Option<u32>,
    pub max_boards: Option<u32>,
    pub reason: Option<String>,
    pub offline_grace: bool,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CachedOnlineLicenseCheck {
    token_hash: String,
    checked_at_ms: u64,
    result: OnlineLicenseCheckResult,
}

fn parse_semver_tuple(v: &str) -> (u32, u32, u32) {
    let clean = v.trim().trim_start_matches('v');
    let core = clean.split('-').next().unwrap_or("");
    let mut parts = core.split('.').map(|s| s.parse::<u32>().unwrap_or(0));
    (
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
    )
}

fn is_newer_version(current: &str, candidate: &str) -> bool {
    parse_semver_tuple(candidate) > parse_semver_tuple(current)
}

fn is_trusted_release_asset_url(url: &str) -> bool {
    url.starts_with("https://github.com/Jauysh/opennote/releases/")
        || url.starts_with("https://github.com/Jauysh/opennode/releases/")
}

/// Pin `main` window to exact primary monitor physical pixels `(x, y, width, height)`
/// WITHOUT `maximized: true` and WITHOUT `SetWindowRgn`, eliminating DWM border/client shifts!
fn pin_main_window_to_monitor(main_win: &tauri::WebviewWindow) {
    let monitor = main_win
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| main_win.primary_monitor().ok().flatten());

    if let Some(mon) = monitor {
        let pos = mon.position();
        let sz = mon.size();
        let _ = main_win.set_position(PhysicalPosition::new(pos.x, pos.y));
        let _ = main_win.set_size(PhysicalSize::new(sz.width, sz.height));

        #[cfg(target_os = "windows")]
        if let Ok(m_hwnd) = main_win.hwnd() {
            use windows_sys::Win32::Foundation::HWND;
            use windows_sys::Win32::UI::WindowsAndMessaging::{SetWindowPos, SWP_NOACTIVATE, SWP_NOZORDER};
            let main_raw = m_hwnd.0 as HWND;
            unsafe {
                let _ = SetWindowPos(
                    main_raw,
                    std::ptr::null_mut(),
                    pos.x,
                    pos.y,
                    sz.width as i32,
                    sz.height as i32,
                    SWP_NOZORDER | SWP_NOACTIVATE,
                );
            }
        }
    }
}

fn position_dock_initial(main_win: &tauri::WebviewWindow, dock_win: &tauri::WebviewWindow) {
    let monitor = main_win
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| main_win.primary_monitor().ok().flatten());

    if let Some(mon) = monitor {
        let pos = mon.position();
        let sz = mon.size();
        if let Ok(dock_sz) = dock_win.outer_size() {
            let x = pos.x + ((sz.width as i32 - dock_sz.width as i32) / 2).max(20);
            let y = pos.y + (sz.height as i32 - dock_sz.height as i32 - 28).max(40);
            let _ = dock_win.set_position(PhysicalPosition::new(x, y));
        }
    }
}

fn emit_dock_bounds(
    app: &AppHandle,
    main_win: &tauri::WebviewWindow,
    dock_win: &tauri::WebviewWindow,
) {
    let scale = main_win.scale_factor().unwrap_or(1.0).max(0.5);
    if let (Ok(m_pos), Ok(d_pos), Ok(d_sz)) = (
        main_win.outer_position(),
        dock_win.outer_position(),
        dock_win.outer_size(),
    ) {
        let payload = DockBoundsPayload {
            x: (d_pos.x - m_pos.x) as f64 / scale,
            y: (d_pos.y - m_pos.y) as f64 / scale,
            width: d_sz.width as f64 / scale,
            height: d_sz.height as f64 / scale,
        };
        let _ = app.emit("dock-bounds-changed", payload);
    }
}

#[cfg(target_os = "windows")]
fn configure_win32_dock_and_owner(
    main_win: &tauri::WebviewWindow,
    dock_win: &tauri::WebviewWindow,
) {
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetWindowDisplayAffinity, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE,
        GWLP_HWNDPARENT, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
        WDA_EXCLUDEFROMCAPTURE, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
    };

    if let (Ok(m_hwnd), Ok(d_hwnd)) = (main_win.hwnd(), dock_win.hwnd()) {
        let main_raw = m_hwnd.0 as HWND;
        let dock_raw = d_hwnd.0 as HWND;
        unsafe {
            let ex = GetWindowLongPtrW(dock_raw, GWL_EXSTYLE);
            SetWindowLongPtrW(
                dock_raw,
                GWL_EXSTYLE,
                ex | (WS_EX_NOACTIVATE as isize) | (WS_EX_TOOLWINDOW as isize),
            );
            // Set main_win as owner of dock_win so Windows kernel NEVER orders main_win above dock_win!
            SetWindowLongPtrW(dock_raw, GWLP_HWNDPARENT, main_raw as isize);
            let _ = SetWindowDisplayAffinity(dock_raw, WDA_EXCLUDEFROMCAPTURE);
            let _ = SetWindowPos(
                dock_raw,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
    }
}

#[cfg(target_os = "windows")]
fn set_win32_exclude_from_capture(window: &tauri::WebviewWindow, exclude: bool) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE, WDA_NONE,
    };
    if let Ok(hwnd) = window.hwnd() {
        let raw = hwnd.0 as windows_sys::Win32::Foundation::HWND;
        unsafe {
            let flag = if exclude { WDA_EXCLUDEFROMCAPTURE } else { WDA_NONE };
            let _ = SetWindowDisplayAffinity(raw, flag);
        }
    }
}

#[tauri::command]
fn set_desktop_overlay_mode(
    app: AppHandle,
    state: State<'_, OverlayRuntimeState>,
    mode: String,
) -> Result<(), String> {
    let main_win = app
        .get_webview_window("main")
        .ok_or_else(|| "main window not found".to_string())?;
    let dock_win = app
        .get_webview_window("dock")
        .ok_or_else(|| "dock window not found".to_string())?;

    if let Ok(mut guard) = state.mode.lock() {
        *guard = mode.clone();
    }

    // Keep main_win pinned at exact monitor physical coordinates in ALL modes (0px shift!)
    pin_main_window_to_monitor(&main_win);

    match mode.as_str() {
        "board" => {
            let _ = dock_win.hide();
            #[cfg(target_os = "windows")]
            {
                set_win32_exclude_from_capture(&main_win, false);
            }
            let _ = main_win.set_always_on_top(false);
            let _ = main_win.set_ignore_cursor_events(false);
            let _ = main_win.show();
            let _ = main_win.set_focus();
        }
        "cursor" => {
            let _ = main_win.set_always_on_top(true);
            let _ = main_win.set_ignore_cursor_events(true);
            let _ = dock_win.show();
            let _ = dock_win.set_always_on_top(true);
            #[cfg(target_os = "windows")]
            {
                configure_win32_dock_and_owner(&main_win, &dock_win);
            }
            emit_dock_bounds(&app, &main_win, &dock_win);
        }
        "pen" | "eraser" | "crop" => {
            let _ = main_win.set_always_on_top(true);
            let _ = main_win.set_ignore_cursor_events(false);
            let _ = dock_win.show();
            let _ = dock_win.set_always_on_top(true);
            #[cfg(target_os = "windows")]
            {
                configure_win32_dock_and_owner(&main_win, &dock_win);
            }
            emit_dock_bounds(&app, &main_win, &dock_win);
        }
        _ => return Err(format!("Unsupported overlay mode: {mode}")),
    }

    let _ = app.emit("overlay-mode-changed", OverlayStatePayload { mode });
    Ok(())
}

#[tauri::command]
fn set_overlay_pen_color(app: AppHandle, color: String) -> Result<(), String> {
    let _ = app.emit("overlay-color-changed", OverlayColorPayload { color });
    Ok(())
}

#[tauri::command]
fn begin_dock_drag(app: AppHandle, state: State<'_, OverlayRuntimeState>) -> Result<(), String> {
    let dock_win = app
        .get_webview_window("dock")
        .ok_or_else(|| "dock window not found".to_string())?;
    let pos = dock_win.outer_position().map_err(|e| e.to_string())?;
    if let Ok(mut guard) = state.drag_origin.lock() {
        *guard = (pos.x, pos.y);
    }
    Ok(())
}

#[tauri::command]
fn update_dock_drag(
    app: AppHandle,
    state: State<'_, OverlayRuntimeState>,
    dx_css: f64,
    dy_css: f64,
) -> Result<(), String> {
    let main_win = app
        .get_webview_window("main")
        .ok_or_else(|| "main window not found".to_string())?;
    let dock_win = app
        .get_webview_window("dock")
        .ok_or_else(|| "dock window not found".to_string())?;

    let (ox, oy) = state
        .drag_origin
        .lock()
        .map(|g| *g)
        .unwrap_or((40, 860));

    let scale = dock_win.scale_factor().unwrap_or(1.0).max(0.5);
    let tx = ox + (dx_css * scale).round() as i32;
    let ty = oy + (dy_css * scale).round() as i32;

    let monitor = main_win
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| main_win.primary_monitor().ok().flatten());

    let (nx, ny) = if let (Some(mon), Ok(d_sz)) = (monitor, dock_win.outer_size()) {
        let mp = mon.position();
        let ms = mon.size();
        let max_x = (mp.x + ms.width as i32 - d_sz.width as i32 - 8).max(mp.x + 8);
        let max_y = (mp.y + ms.height as i32 - d_sz.height as i32 - 8).max(mp.y + 8);
        (tx.clamp(mp.x + 8, max_x), ty.clamp(mp.y + 8, max_y))
    } else {
        (tx, ty)
    };

    #[cfg(target_os = "windows")]
    if let Ok(d_hwnd) = dock_win.hwnd() {
        use windows_sys::Win32::Foundation::HWND;
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOSIZE,
        };
        let dock_raw = d_hwnd.0 as HWND;
        unsafe {
            let _ = SetWindowPos(
                dock_raw,
                HWND_TOPMOST,
                nx,
                ny,
                0,
                0,
                SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = dock_win.set_position(PhysicalPosition::new(nx, ny));
    }

    emit_dock_bounds(&app, &main_win, &dock_win);
    Ok(())
}

fn resize_and_clamp_dock(app: &AppHandle, width_css: f64, height_css: f64) -> Result<(), String> {
    let main_win = app
        .get_webview_window("main")
        .ok_or_else(|| "main window not found".to_string())?;
    let dock_win = app
        .get_webview_window("dock")
        .ok_or_else(|| "dock window not found".to_string())?;

    let scale = dock_win.scale_factor().unwrap_or(1.0).max(0.5);
    let new_w = (width_css.clamp(60.0, 1240.0) * scale).round() as u32;
    let new_h = (height_css.clamp(60.0, 120.0) * scale).round() as u32;

    let cur_pos = dock_win
        .outer_position()
        .unwrap_or(PhysicalPosition::new(40, 860));

    let monitor = main_win
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| main_win.primary_monitor().ok().flatten());

    let (nx, ny) = if let Some(mon) = monitor {
        let mp = mon.position();
        let ms = mon.size();
        let max_x = (mp.x + ms.width as i32 - new_w as i32 - 8).max(mp.x + 8);
        let max_y = (mp.y + ms.height as i32 - new_h as i32 - 8).max(mp.y + 8);
        (cur_pos.x.clamp(mp.x + 8, max_x), cur_pos.y.clamp(mp.y + 8, max_y))
    } else {
        (cur_pos.x, cur_pos.y)
    };

    #[cfg(target_os = "windows")]
    if let Ok(d_hwnd) = dock_win.hwnd() {
        use windows_sys::Win32::Foundation::HWND;
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE,
        };
        let dock_raw = d_hwnd.0 as HWND;
        unsafe {
            let _ = SetWindowPos(
                dock_raw,
                HWND_TOPMOST,
                nx,
                ny,
                new_w as i32,
                new_h as i32,
                SWP_NOACTIVATE,
            );
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = dock_win.set_size(PhysicalSize::new(new_w, new_h));
        let _ = dock_win.set_position(PhysicalPosition::new(nx, ny));
    }

    emit_dock_bounds(app, &main_win, &dock_win);
    Ok(())
}

#[tauri::command]
fn set_dock_collapsed(app: AppHandle, collapsed: bool) -> Result<(), String> {
    let (w, h) = if collapsed { (68.0, 68.0) } else { (860.0, 78.0) };
    resize_and_clamp_dock(&app, w, h)
}

#[tauri::command]
fn sync_dock_size(app: AppHandle, width_css: f64, height_css: f64) -> Result<(), String> {
    resize_and_clamp_dock(&app, width_css, height_css)
}

fn trigger_staged_update_on_exit(staged: &StagedUpdateState) {
    let already_applying = staged.applying.lock().map(|g| *g).unwrap_or(false);
    if already_applying {
        return;
    }
    if let Some(path) = staged.installer_path.lock().ok().and_then(|g| g.clone()) {
        if path.exists() {
            if let Ok(mut g) = staged.applying.lock() {
                *g = true;
            }
            #[cfg(target_os = "windows")]
            {
                let _ = spawn_windows_silent_installer(&path, false);
            }
        }
    }
}

#[tauri::command]
fn quit_application(app: AppHandle, staged: State<'_, StagedUpdateState>) {
    trigger_staged_update_on_exit(&staged);
    app.exit(0);
}

#[cfg(target_os = "windows")]
fn capture_region_png_bytes(x: i32, y: i32, w: i32, h: i32) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC,
        GetDIBits, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
        SRCCOPY,
    };

    let width = w.max(2);
    let height = h.max(2);

    unsafe {
        let screen_dc = GetDC(std::ptr::null_mut());
        if screen_dc.is_null() {
            return Err("Failed to acquire screen DC".into());
        }
        let mem_dc = CreateCompatibleDC(screen_dc);
        let bmp = CreateCompatibleBitmap(screen_dc, width, height);
        let old = SelectObject(mem_dc, bmp);

        let ok = BitBlt(mem_dc, 0, 0, width, height, screen_dc, x, y, SRCCOPY);
        if ok == 0 {
            SelectObject(mem_dc, old);
            DeleteObject(bmp);
            DeleteDC(mem_dc);
            ReleaseDC(std::ptr::null_mut(), screen_dc);
            return Err("BitBlt failed".into());
        }

        let mut bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB,
                biSizeImage: 0,
                biXPelsPerMeter: 0,
                biYPelsPerMeter: 0,
                biClrUsed: 0,
                biClrImportant: 0,
            },
            bmiColors: [std::mem::zeroed()],
        };

        let mut bgra = vec![0u8; (width * height * 4) as usize];
        GetDIBits(
            mem_dc,
            bmp,
            0,
            height as u32,
            bgra.as_mut_ptr() as *mut _,
            &mut bmi,
            DIB_RGB_COLORS,
        );

        SelectObject(mem_dc, old);
        DeleteObject(bmp);
        DeleteDC(mem_dc);
        ReleaseDC(std::ptr::null_mut(), screen_dc);

        for px in bgra.chunks_exact_mut(4) {
            px.swap(0, 2);
            px[3] = 255;
        }

        let mut png_out = Vec::new();
        {
            let mut encoder = png::Encoder::new(&mut png_out, width as u32, height as u32);
            encoder.set_color(png::ColorType::Rgba);
            encoder.set_depth(png::BitDepth::Eight);
            encoder.set_compression(png::Compression::Fast);
            let mut writer = encoder.write_header().map_err(|e| e.to_string())?;
            writer.write_image_data(&bgra).map_err(|e| e.to_string())?;
        }
        Ok(png_out)
    }
}

#[cfg(not(target_os = "windows"))]
fn capture_region_png_bytes(x: i32, y: i32, w: i32, h: i32) -> Result<Vec<u8>, String> {
    let tmp = std::env::temp_dir().join(format!("opennote_crop_{}.png", std::process::id()));
    let rect_arg = format!("{},{},{},{}", x.max(0), y.max(0), w.max(2), h.max(2));
    let status = Command::new("screencapture")
        .args(["-x", "-R", &rect_arg, tmp.to_string_lossy().as_ref()])
        .status()
        .map_err(|e| format!("Screen capture command error: {e}"))?;
    if !status.success() {
        return Err("screencapture exited with non-zero code".into());
    }
    let bytes = fs::read(&tmp).map_err(|e| e.to_string())?;
    let _ = fs::remove_file(&tmp);
    Ok(bytes)
}

#[tauri::command]
async fn capture_screen_region(
    app: AppHandle,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    scale_factor: f64,
) -> Result<String, String> {
    let main_win = app.get_webview_window("main");
    let dock_win = app.get_webview_window("dock");

    #[cfg(target_os = "windows")]
    {
        if let Some(ref mw) = main_win {
            set_win32_exclude_from_capture(mw, true);
        }
        if let (Some(ref mw), Some(ref dw)) = (&main_win, &dock_win) {
            configure_win32_dock_and_owner(mw, dw);
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        if let Some(ref mw) = main_win {
            let _ = mw.hide();
        }
        if let Some(ref dw) = dock_win {
            let _ = dw.hide();
        }
        std::thread::sleep(Duration::from_millis(60));
    }

    #[cfg(target_os = "windows")]
    let (px, py, pw, ph) = {
        let base_pos = main_win
            .as_ref()
            .and_then(|mw| mw.outer_position().ok())
            .unwrap_or(PhysicalPosition::new(0, 0));
        (
            base_pos.x + (x * scale_factor).round() as i32,
            base_pos.y + (y * scale_factor).round() as i32,
            (width * scale_factor).round() as i32,
            (height * scale_factor).round() as i32,
        )
    };

    #[cfg(not(target_os = "windows"))]
    let _ = scale_factor;
    #[cfg(not(target_os = "windows"))]
    let (px, py, pw, ph) = (
        x.round() as i32,
        y.round() as i32,
        width.round() as i32,
        height.round() as i32,
    );

    let capture_res = tauri::async_runtime::spawn_blocking(move || {
        capture_region_png_bytes(px, py, pw, ph)
    })
    .await
    .map_err(|e| e.to_string())?;

    #[cfg(target_os = "windows")]
    if let Some(ref mw) = main_win {
        set_win32_exclude_from_capture(mw, false);
    }

    #[cfg(not(target_os = "windows"))]
    {
        if let Some(ref mw) = main_win {
            let _ = mw.show();
        }
        if let Some(ref dw) = dock_win {
            let _ = dw.show();
        }
    }

    let png_bytes = capture_res?;
    let encoded = tauri::async_runtime::spawn_blocking(move || BASE64.encode(png_bytes))
        .await
        .map_err(|e| e.to_string())?;
    Ok(format!("data:image/png;base64,{encoded}"))
}

#[tauri::command]
async fn capture_full_screen(app: AppHandle) -> Result<String, String> {
    let main_win = app
        .get_webview_window("main")
        .ok_or_else(|| "main window not found".to_string())?;
    let dock_win = app.get_webview_window("dock");

    let monitor = main_win
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| main_win.primary_monitor().ok().flatten());

    let (mx, my, mw, mh) = if let Some(mon) = monitor {
        let p = mon.position();
        let s = mon.size();
        (p.x, p.y, s.width as i32, s.height as i32)
    } else {
        (0, 0, 1920, 1080)
    };

    #[cfg(target_os = "windows")]
    {
        set_win32_exclude_from_capture(&main_win, true);
        if let Some(ref dw) = dock_win {
            configure_win32_dock_and_owner(&main_win, dw);
        }
        std::thread::sleep(Duration::from_millis(18));
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = main_win.hide();
        if let Some(ref dw) = dock_win {
            let _ = dw.hide();
        }
        std::thread::sleep(Duration::from_millis(60));
    }

    let capture_res = tauri::async_runtime::spawn_blocking(move || {
        capture_region_png_bytes(mx, my, mw, mh)
    })
    .await
    .map_err(|e| e.to_string())?;

    #[cfg(target_os = "windows")]
    set_win32_exclude_from_capture(&main_win, false);

    #[cfg(not(target_os = "windows"))]
    {
        let _ = main_win.show();
        if let Some(ref dw) = dock_win {
            let _ = dw.show();
        }
    }

    let png_bytes = capture_res?;
    let encoded = tauri::async_runtime::spawn_blocking(move || BASE64.encode(png_bytes))
        .await
        .map_err(|e| e.to_string())?;
    Ok(format!("data:image/png;base64,{encoded}"))
}

fn fetch_latest_release_info() -> Result<UpdateCheckInfo, String> {
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(6))
        .build();

    let endpoints = [
        "https://api.github.com/repos/Jauysh/opennote/releases/latest",
        "https://api.github.com/repos/Jauysh/opennode/releases/latest",
    ];

    let mut last_err = String::from("Release endpoint unreachable");
    let mut rel_opt: Option<serde_json::Value> = None;

    for ep in endpoints {
        match agent
            .get(ep)
            .set("User-Agent", "OpenNote-Desktop-Updater")
            .set("Accept", "application/vnd.github+json")
            .call()
        {
            Ok(resp) => {
                if let Ok(json) = resp.into_json::<serde_json::Value>() {
                    rel_opt = Some(json);
                    break;
                }
            }
            Err(e) => {
                last_err = format!("Update check skipped: {e}");
            }
        }
    }

    let rel = rel_opt.ok_or(last_err)?;

    let latest_version = rel["tag_name"]
        .as_str()
        .unwrap_or(&current_version)
        .trim_start_matches('v')
        .to_string();

    let release_url = rel["html_url"]
        .as_str()
        .unwrap_or("https://github.com/Jauysh/opennode/releases/latest")
        .to_string();

    let mut download_url: Option<String> = None;
    let mut sha256_url: Option<String> = None;
    if let Some(assets) = rel["assets"].as_array() {
        for a in assets {
            let name = a["name"].as_str().unwrap_or("");
            if name == "OpenNote-x64-setup.exe.sha256" {
                if let Some(u) = a["browser_download_url"].as_str() {
                    sha256_url = Some(u.to_string());
                }
            }
            if name == "OpenNote-x64-setup.exe"
                || name == "OpenNode-x64-setup.exe"
                || name.ends_with("x64-setup.exe")
            {
                if let Some(u) = a["browser_download_url"].as_str() {
                    if download_url.is_none() || name == "OpenNote-x64-setup.exe" {
                        download_url = Some(u.to_string());
                    }
                }
            }
        }
    }

    Ok(UpdateCheckInfo {
        current_version,
        latest_version,
        download_url,
        sha256_url,
        release_url,
        staged: false,
    })
}

fn compute_sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

fn fetch_expected_sha256(agent: &ureq::Agent, sha256_url: Option<&str>) -> Result<Option<String>, String> {
    let Some(url) = sha256_url else {
        return Ok(None);
    };
    if !is_trusted_release_asset_url(url) {
        return Err("Untrusted SHA-256 manifest origin".into());
    }
    let text = agent
        .get(url)
        .set("User-Agent", "OpenNote-Desktop-Updater")
        .call()
        .map_err(|e| format!("SHA-256 fetch failed: {e}"))?
        .into_string()
        .map_err(|e| e.to_string())?;
    let hex = text
        .split_whitespace()
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    if hex.len() == 64 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
        Ok(Some(hex))
    } else {
        Err("Malformed SHA-256 manifest".into())
    }
}

fn download_and_verify_installer(
    download_url: &str,
    sha256_url: Option<&str>,
    version_tag: &str,
) -> Result<PathBuf, String> {
    if !is_trusted_release_asset_url(download_url) {
        return Err("Untrusted update origin".into());
    }

    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(45))
        .build();

    let expected_sha = fetch_expected_sha256(&agent, sha256_url)?;

    let safe_ver: String = version_tag
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '.' || *c == '-')
        .collect();
    let final_path = std::env::temp_dir().join(format!("OpenNote-staged-{safe_ver}-setup.exe"));

    if let Ok(existing) = fs::read(&final_path) {
        if existing.len() >= 400_000 && existing[0] == b'M' && existing[1] == b'Z' {
            let ok_hash = expected_sha
                .as_ref()
                .map(|exp| compute_sha256_hex(&existing) == *exp)
                .unwrap_or(true);
            if ok_hash {
                return Ok(final_path);
            }
        }
    }

    let resp = agent
        .get(download_url)
        .set("User-Agent", "OpenNote-Desktop-Updater")
        .call()
        .map_err(|e| format!("Download failed: {e}"))?;

    let mut bytes = Vec::new();
    resp.into_reader()
        .take(25 * 1024 * 1024)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;

    // 1. Verify genuine Windows PE executable header ("MZ")
    if bytes.len() < 400_000 || bytes[0] != b'M' || bytes[1] != b'Z' {
        return Err("Invalid installer binary received".into());
    }

    // 2. Cryptographic SHA-256 verification against release manifest
    if let Some(exp) = expected_sha {
        let actual = compute_sha256_hex(&bytes);
        if actual != exp {
            return Err("SHA-256 cryptographic checksum mismatch; update aborted".into());
        }
    }

    let part_path = final_path.with_extension("part");
    fs::write(&part_path, &bytes).map_err(|e| e.to_string())?;
    fs::rename(&part_path, &final_path).map_err(|e| e.to_string())?;
    Ok(final_path)
}

#[cfg(target_os = "windows")]
fn spawn_windows_silent_installer(installer_path: &Path, relaunch_after: bool) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    let script_path = std::env::temp_dir().join("opennote_apply_update.cmd");
    let target_exe = PathBuf::from(r"C:\Program Files\OpenNote\OpenNote.exe");
    let relaunch_line = if relaunch_after {
        format!("if exist \"{}\" start \"\" \"{}\"\r\n", target_exe.to_string_lossy(), target_exe.to_string_lossy())
    } else {
        String::new()
    };

    let script = format!(
        "@echo off\r\ntimeout /t 1 /nobreak >nul\r\nstart /wait \"\" \"{}\" /S\r\nif exist \"C:\\Program Files\\OpenNode\\uninstall.exe\" start /wait \"\" \"C:\\Program Files\\OpenNode\\uninstall.exe\" /S\r\nif exist \"C:\\Users\\Public\\Desktop\\OpenNode.lnk\" del /f /q \"C:\\Users\\Public\\Desktop\\OpenNode.lnk\" >nul 2>&1\r\ndel /f /q \"{}\" >nul 2>&1\r\n{}del /f /q \"%~f0\" >nul 2>&1\r\n",
        installer_path.to_string_lossy(),
        installer_path.to_string_lossy(),
        relaunch_line,
    );
    fs::write(&script_path, script.as_bytes()).map_err(|e| e.to_string())?;

    Command::new("cmd.exe")
        .args(["/C", script_path.to_string_lossy().as_ref()])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| e.to_string())?;

    Ok(())
}

#[tauri::command]
async fn check_app_update(staged: State<'_, StagedUpdateState>) -> Result<UpdateCheckInfo, String> {
    let mut info = tauri::async_runtime::spawn_blocking(fetch_latest_release_info)
        .await
        .map_err(|e| e.to_string())??;
    if let Ok(guard) = staged.installer_path.lock() {
        info.staged = guard.is_some();
    }
    Ok(info)
}

#[tauri::command]
async fn stage_app_update(staged: State<'_, StagedUpdateState>) -> Result<UpdateCheckInfo, String> {
    let mut info = tauri::async_runtime::spawn_blocking(fetch_latest_release_info)
        .await
        .map_err(|e| e.to_string())??;
    if is_newer_version(&info.current_version, &info.latest_version) {
        if let Some(url) = info.download_url.clone() {
            let sha_url = info.sha256_url.clone();
            let ver = info.latest_version.clone();
            let path = tauri::async_runtime::spawn_blocking(move || {
                download_and_verify_installer(&url, sha_url.as_deref(), &ver)
            })
            .await
            .map_err(|e| e.to_string())??;
            if let Ok(mut p_guard) = staged.installer_path.lock() {
                *p_guard = Some(path);
            }
            if let Ok(mut v_guard) = staged.version.lock() {
                *v_guard = Some(info.latest_version.clone());
            }
            info.staged = true;
        }
    }
    Ok(info)
}

#[tauri::command]
fn apply_staged_update(
    app: AppHandle,
    staged: State<'_, StagedUpdateState>,
    relaunch: bool,
) -> Result<bool, String> {
    let maybe_path = staged
        .installer_path
        .lock()
        .ok()
        .and_then(|g| g.clone());

    let Some(path) = maybe_path else {
        return Ok(false);
    };
    if !path.exists() {
        return Ok(false);
    }

    if let Ok(mut app_flag) = staged.applying.lock() {
        if *app_flag {
            return Ok(true);
        }
        *app_flag = true;
    }

    #[cfg(target_os = "windows")]
    {
        spawn_windows_silent_installer(&path, relaunch)?;
        app.exit(0);
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, relaunch);
    }

    Ok(true)
}

#[tauri::command]
async fn install_app_update(
    app: AppHandle,
    staged: State<'_, StagedUpdateState>,
    download_url: String,
    sha256_url: Option<String>,
) -> Result<(), String> {
    let path = tauri::async_runtime::spawn_blocking(move || {
        download_and_verify_installer(&download_url, sha256_url.as_deref(), "manual")
    })
    .await
    .map_err(|e| e.to_string())??;
    if let Ok(mut app_flag) = staged.applying.lock() {
        *app_flag = true;
    }

    #[cfg(target_os = "windows")]
    {
        spawn_windows_silent_installer(&path, true)?;
        app.exit(0);
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, path);
        open_url_in_browser("https://github.com/Jauysh/opennote/releases/latest");
    }

    Ok(())
}

fn sanitize_asset_id(raw: &str) -> String {
    raw.chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(80)
        .collect()
}

fn assets_dir_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("assets");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

#[tauri::command]
async fn store_binary_asset(
    app: AppHandle,
    asset_id: String,
    bytes: Vec<u8>,
) -> Result<(), String> {
    let clean_id = sanitize_asset_id(&asset_id);
    if clean_id.is_empty() {
        return Err("Empty asset_id".into());
    }
    let dir = assets_dir_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let final_path = dir.join(format!("{clean_id}.bin"));
        if final_path.exists() {
            return Ok(());
        }
        let tmp_path = dir.join(format!("{clean_id}.tmp"));
        fs::write(&tmp_path, &bytes).map_err(|e| e.to_string())?;
        fs::rename(&tmp_path, &final_path).map_err(|e| e.to_string())?;
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn load_binary_asset(app: AppHandle, asset_id: String) -> Result<Option<Vec<u8>>, String> {
    let clean_id = sanitize_asset_id(&asset_id);
    if clean_id.is_empty() {
        return Ok(None);
    }
    let dir = assets_dir_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let path = dir.join(format!("{clean_id}.bin"));
        if !path.exists() {
            return Ok(None);
        }
        let bytes = fs::read(path).map_err(|e| e.to_string())?;
        Ok(Some(bytes))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(target_os = "windows")]
fn detect_dns_domain_name() -> Option<String> {
    use windows_sys::Win32::System::SystemInformation::{
        ComputerNameDnsDomain, GetComputerNameExW,
    };
    unsafe {
        let mut n_size: u32 = 0;
        let _ = GetComputerNameExW(ComputerNameDnsDomain, std::ptr::null_mut(), &mut n_size);
        if n_size > 1 {
            let mut buf = vec![0u16; n_size as usize];
            let ok = GetComputerNameExW(ComputerNameDnsDomain, buf.as_mut_ptr(), &mut n_size);
            if ok != 0 {
                buf.truncate(n_size as usize);
                let domain = String::from_utf16_lossy(&buf)
                    .trim_matches(char::from(0))
                    .trim()
                    .to_string();
                if !domain.is_empty() {
                    return Some(domain);
                }
            }
        }
    }
    std::env::var("USERDNSDOMAIN")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

#[cfg(not(target_os = "windows"))]
fn detect_dns_domain_name() -> Option<String> {
    None
}

fn fleet_policy_exists() -> bool {
    let candidates = [
        PathBuf::from(r"C:\ProgramData\OpenNote\policy.json"),
        PathBuf::from("/Library/Application Support/OpenNote/policy.json"),
    ];
    candidates.iter().any(|p| p.exists())
}

fn read_or_init_first_seen_ms(app: &AppHandle) -> u64 {
    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let Ok(dir) = app.path().app_local_data_dir() else {
        return now_ms;
    };
    let _ = fs::create_dir_all(&dir);
    let marker = dir.join("eval_start.txt");
    if let Ok(raw) = fs::read_to_string(&marker) {
        if let Ok(parsed) = raw.trim().parse::<u64>() {
            if parsed > 0 {
                return parsed;
            }
        }
    }
    let _ = fs::write(&marker, now_ms.to_string());
    now_ms
}

fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    let digest = hasher.finalize();
    let mut out = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{:02x}", b);
    }
    out
}

fn compute_anonymous_board_hash(app: &AppHandle) -> String {
    let first_seen = read_or_init_first_seen_ms(app);
    let host = std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_default();
    let domain = detect_dns_domain_name().unwrap_or_default();
    let salt = if let Ok(dir) = app.path().app_local_data_dir() {
        let _ = fs::create_dir_all(&dir);
        let salt_path = dir.join("board_id.txt");
        if let Ok(existing) = fs::read_to_string(&salt_path) {
            let trimmed = existing.trim().to_string();
            if !trimmed.is_empty() {
                trimmed
            } else {
                let created = format!("{}-{}", first_seen, std::process::id());
                let _ = fs::write(&salt_path, &created);
                created
            }
        } else {
            let created = format!("{}-{}", first_seen, std::process::id());
            let _ = fs::write(&salt_path, &created);
            created
        }
    } else {
        first_seen.to_string()
    };
    sha256_hex(&format!("opennote-board-v1|{host}|{domain}|{salt}"))
}

#[tauri::command]
async fn check_license_online(
    app: AppHandle,
    server_url: String,
    token: String,
) -> Result<OnlineLicenseCheckResult, String> {
    let clean_url = server_url.trim().trim_end_matches('/').to_string();
    if !(clean_url.starts_with("https://")
        || clean_url.starts_with("http://127.0.0.1")
        || clean_url.starts_with("http://localhost"))
    {
        return Err("Invalid license server URL".into());
    }

    tauri::async_runtime::spawn_blocking(move || {
        const SEVEN_DAYS_MS: u64 = 7 * 86_400_000;
        const THIRTY_DAYS_MS: u64 = 30 * 86_400_000;

        let now_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        let token_hash = sha256_hex(&token);
        let cache_path = app
            .path()
            .app_local_data_dir()
            .ok()
            .map(|d| d.join("license_online_cache.json"));

        let cached_opt = cache_path
            .as_ref()
            .and_then(|p| fs::read_to_string(p).ok())
            .and_then(|raw| serde_json::from_str::<CachedOnlineLicenseCheck>(&raw).ok())
            .filter(|c| c.token_hash == token_hash);

        if let Some(ref cached) = cached_opt {
            if cached.result.status == "ok"
                && now_ms.saturating_sub(cached.checked_at_ms) < SEVEN_DAYS_MS
            {
                return Ok(cached.result.clone());
            }
        }

        let board_hash = compute_anonymous_board_hash(&app);
        let endpoint = format!("{clean_url}/api/heartbeat");
        let agent = ureq::AgentBuilder::new()
            .timeout(Duration::from_secs(5))
            .build();

        let resp = agent
            .post(&endpoint)
            .set("User-Agent", "OpenNote-Desktop")
            .send_json(serde_json::json!({
                "token": token,
                "boardHash": board_hash,
                "appVersion": env!("CARGO_PKG_VERSION"),
            }));

        match resp {
            Ok(r) => {
                if let Ok(json) = r.into_json::<serde_json::Value>() {
                    let status = json["status"].as_str().unwrap_or("ok").to_string();
                    let active_boards = json["activeBoards"].as_u64().map(|v| v as u32);
                    let max_boards = json["maxBoards"].as_u64().map(|v| v as u32);
                    let reason = json["reason"].as_str().map(|s| s.to_string());
                    let result = OnlineLicenseCheckResult {
                        status,
                        active_boards,
                        max_boards,
                        reason,
                        offline_grace: false,
                    };
                    if let Some(ref p) = cache_path {
                        if let Some(parent) = p.parent() {
                            let _ = fs::create_dir_all(parent);
                        }
                        let entry = CachedOnlineLicenseCheck {
                            token_hash,
                            checked_at_ms: now_ms,
                            result: result.clone(),
                        };
                        if let Ok(serialized) = serde_json::to_string(&entry) {
                            let tmp = p.with_extension("tmp");
                            if fs::write(&tmp, serialized.as_bytes()).is_ok() {
                                let _ = fs::rename(&tmp, p);
                            }
                        }
                    }
                    return Ok(result);
                }
            }
            Err(_) => {
                // Offline classroom fallback: respect 30-day cached grace window
            }
        }

        if let Some(cached) = cached_opt {
            if now_ms.saturating_sub(cached.checked_at_ms) < THIRTY_DAYS_MS {
                let mut res = cached.result;
                res.offline_grace = true;
                return Ok(res);
            }
        }

        Ok(OnlineLicenseCheckResult {
            status: "offline".to_string(),
            active_boards: None,
            max_boards: None,
            reason: None,
            offline_grace: true,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_deployment_context(app: AppHandle) -> Result<DeploymentContext, String> {
    tauri::async_runtime::spawn_blocking(move || DeploymentContext {
        domain_name: detect_dns_domain_name(),
        has_fleet_policy: fleet_policy_exists(),
        first_seen_epoch_ms: read_or_init_first_seen_ms(&app),
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn load_fleet_policy() -> Result<Option<FleetPolicy>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let candidates = [
            PathBuf::from(r"C:\ProgramData\OpenNote\policy.json"),
            PathBuf::from("/Library/Application Support/OpenNote/policy.json"),
        ];
        for path in candidates {
            if path.exists() {
                if let Ok(raw) = fs::read_to_string(&path) {
                    if let Ok(parsed) = serde_json::from_str::<FleetPolicy>(&raw) {
                        return Ok(Some(parsed));
                    }
                }
            }
        }
        Ok(None)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn autosave_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("autosave.onote"))
}

#[tauri::command]
async fn save_autosave(app: AppHandle, payload: String) -> Result<(), String> {
    let final_path = autosave_file_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let tmp_path = final_path.with_extension("tmp");
        fs::write(&tmp_path, payload.as_bytes()).map_err(|e| e.to_string())?;
        fs::rename(&tmp_path, &final_path).map_err(|e| e.to_string())?;
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn load_autosave(app: AppHandle) -> Result<Option<String>, String> {
    let path = autosave_file_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        if path.exists() {
            let content = fs::read_to_string(path).map_err(|e| e.to_string())?;
            return Ok(Some(content));
        }
        if let Some(parent) = path.parent().and_then(|p| p.parent()) {
            let legacy = parent.join("app.opennode.desktop").join("autosave.onode");
            if legacy.exists() {
                if let Ok(content) = fs::read_to_string(legacy) {
                    return Ok(Some(content));
                }
            }
        }
        Ok(None)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn open_url_in_browser(url: &str) {
    #[cfg(target_os = "windows")]
    {
        let _ = Command::new("cmd").args(["/C", "start", "", url]).spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = Command::new("open").arg(url).spawn();
    }
    #[cfg(target_os = "linux")]
    {
        let _ = Command::new("xdg-open").arg(url).spawn();
    }
}

#[tauri::command]
async fn save_pdf_and_open_classroom(
    app: AppHandle,
    file_name: String,
    pdf_bytes: Vec<u8>,
) -> Result<String, String> {
    let desktop_fallback = app
        .path()
        .desktop_dir()
        .unwrap_or_else(|_| std::env::temp_dir());

    tauri::async_runtime::spawn_blocking(move || {
        let target_dir = {
            let gdrive = PathBuf::from("G:\\My Drive\\Classroom");
            let gdrive_ru = PathBuf::from("G:\\Мой диск\\Classroom");
            if gdrive.exists() {
                gdrive
            } else if gdrive_ru.exists() {
                gdrive_ru
            } else {
                desktop_fallback.join("OpenNote Lessons")
            }
        };
        fs::create_dir_all(&target_dir).map_err(|e| e.to_string())?;
        let file_path = target_dir.join(&file_name);
        fs::write(&file_path, &pdf_bytes).map_err(|e| e.to_string())?;

        #[cfg(target_os = "windows")]
        {
            let _ = Command::new("explorer.exe")
                .arg(format!("/select,{}", file_path.to_string_lossy()))
                .spawn();
        }
        #[cfg(target_os = "macos")]
        {
            let _ = Command::new("open").arg("-R").arg(&file_path).spawn();
        }

        open_url_in_browser("https://classroom.google.com");
        Ok(file_path.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn google_oauth_pkce_login(
    client_id: String,
    code_verifier: String,
    code_challenge: String,
    scopes: String,
) -> Result<GoogleTokenResponse, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
        listener
            .set_nonblocking(false)
            .map_err(|e| e.to_string())?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let redirect_uri = format!("http://127.0.0.1:{port}");

        let auth_url = format!(
            "https://accounts.google.com/o/oauth2/v2/auth?client_id={}&redirect_uri={}&response_type=code&scope={}&code_challenge={}&code_challenge_method=S256&prompt=select_account",
            urlencoding::encode(&client_id),
            urlencoding::encode(&redirect_uri),
            urlencoding::encode(&scopes),
            urlencoding::encode(&code_challenge),
        );

        open_url_in_browser(&auth_url);

        let (mut stream, _) = listener.accept().map_err(|e| e.to_string())?;
        let _ = stream.set_read_timeout(Some(Duration::from_secs(120)));
        let mut buf = [0u8; 4096];
        let n = stream.read(&mut buf).map_err(|e| e.to_string())?;
        let req_line = String::from_utf8_lossy(&buf[..n]);

        let code = req_line
            .lines()
            .next()
            .and_then(|line| line.split_whitespace().nth(1))
            .and_then(|path| path.split('?').nth(1))
            .and_then(|query| {
                query.split('&').find_map(|kv| {
                    let mut parts = kv.splitn(2, '=');
                    if parts.next() == Some("code") {
                        parts.next().map(|v| urlencoding::decode(v).unwrap_or_default().into_owned())
                    } else {
                        None
                    }
                })
            })
            .ok_or_else(|| "Authorization code not received".to_string())?;

        let html = "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<html><body style='background:#001d3d;color:#ffd600;font-family:sans-serif;text-align:center;padding-top:80px;'><h2>✓ OpenNote Connected</h2><p>You can return to the smartboard now.</p><script>window.close();</script></body></html>";
        let _ = stream.write_all(html.as_bytes());

        let token_resp: serde_json::Value = ureq::post("https://oauth2.googleapis.com/token")
            .send_form(&[
                ("client_id", client_id.as_str()),
                ("code", code.as_str()),
                ("code_verifier", code_verifier.as_str()),
                ("grant_type", "authorization_code"),
                ("redirect_uri", redirect_uri.as_str()),
            ])
            .map_err(|e| format!("Token exchange failed: {e}"))?
            .into_json()
            .map_err(|e| e.to_string())?;

        let access_token = token_resp["access_token"]
            .as_str()
            .ok_or_else(|| "Missing access_token in OAuth response".to_string())?
            .to_string();

        let email = ureq::get("https://www.googleapis.com/oauth2/v2/userinfo")
            .set("Authorization", &format!("Bearer {access_token}"))
            .call()
            .ok()
            .and_then(|r| r.into_json::<serde_json::Value>().ok())
            .and_then(|j| j["email"].as_str().map(|s| s.to_string()));

        Ok(GoogleTokenResponse {
            access_token,
            email,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(OverlayRuntimeState {
            mode: Mutex::new("board".to_string()),
            drag_origin: Mutex::new((40, 860)),
        })
        .manage(StagedUpdateState {
            installer_path: Mutex::new(None),
            version: Mutex::new(None),
            applying: Mutex::new(false),
        })
        .setup(|app| {
            if let Some(mw) = app.get_webview_window("main") {
                pin_main_window_to_monitor(&mw);
                if let Some(dw) = app.get_webview_window("dock") {
                    position_dock_initial(&mw, &dw);
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "dock" {
                if let WindowEvent::Moved(_) | WindowEvent::Resized(_) = event {
                    let app = window.app_handle();
                    if let (Some(mw), Some(dw)) =
                        (app.get_webview_window("main"), app.get_webview_window("dock"))
                    {
                        emit_dock_bounds(app, &mw, &dw);
                    }
                }
            } else if window.label() == "main" {
                if let WindowEvent::CloseRequested { .. } = event {
                    let app = window.app_handle();
                    let staged = app.state::<StagedUpdateState>();
                    trigger_staged_update_on_exit(&staged);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            set_desktop_overlay_mode,
            set_overlay_pen_color,
            begin_dock_drag,
            update_dock_drag,
            set_dock_collapsed,
            sync_dock_size,
            quit_application,
            capture_screen_region,
            capture_full_screen,
            check_app_update,
            stage_app_update,
            apply_staged_update,
            install_app_update,
            store_binary_asset,
            load_binary_asset,
            load_fleet_policy,
            get_deployment_context,
            check_license_online,
            save_autosave,
            load_autosave,
            save_pdf_and_open_classroom,
            google_oauth_pkce_login,
        ])
        .run(tauri::generate_context!())
        .expect("error while running OpenNote application");
}
