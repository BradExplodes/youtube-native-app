//! WebView2 hints for webviews nobody is looking at.
//!
//! `MemoryUsageTargetLevel::Low` lets WebView2 drop caches and GPU resources and page
//! memory out. Scripts and audio keep running. Used for the always-hidden player, and
//! for our UI while it's minimized.
//!
//! Our UI is also made invisible while minimized (`set_hidden`): otherwise WebView2
//! keeps drawing it, animations and all, at the display's full refresh rate.
//!
//! Never make the player invisible. Chromium defers loading media in a hidden page
//! until it is shown, so YouTube Music's player fetches audio but never starts:
//! nothing plays (v1.2.2).

use tauri::WebviewWindow;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
    ICoreWebView2_19,
};
use windows_core::Interface;

pub fn set_low_memory(window: &WebviewWindow, low: bool) {
    let label = window.label().to_string();
    let result = window.with_webview(move |webview| {
        let level = if low {
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
        } else {
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
        };
        // SAFETY: plain COM calls on the webview's own controller, made on the UI
        // thread by `with_webview`.
        let set = unsafe {
            webview
                .controller()
                .CoreWebView2()
                .and_then(|core| core.cast::<ICoreWebView2_19>())
                .and_then(|core| core.SetMemoryUsageTargetLevel(level))
        };
        if let Err(e) = set {
            // Older WebView2 runtimes lack the API; it's only an optimization.
            log::warn!("[webview] memory level for {label}: {e}");
        }
    });
    if let Err(e) = result {
        log::warn!("[webview] {e}");
    }
}

/** A window was hidden or restored. Hidden, it stops drawing entirely (the page
 *  sees itself as hidden: no animation frames, no GPU work) and its memory can be
 *  trimmed; restored, both come back. Without this a minimized window kept animating
 *  (the "now playing" bars cost ~40% of a GPU on a 520 Hz display). */
pub fn set_hidden(window: &WebviewWindow, hidden: bool) {
    let label = window.label().to_string();
    let result = window.with_webview(move |webview| {
        // SAFETY: a plain COM call on the webview's own controller, made on the UI
        // thread by `with_webview`.
        if let Err(e) = unsafe { webview.controller().SetIsVisible(!hidden) } {
            log::warn!("[webview] visibility for {label}: {e}");
        }
    });
    if let Err(e) = result {
        log::warn!("[webview] {e}");
    }
    set_low_memory(window, hidden);
}
