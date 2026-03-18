#![allow(static_mut_refs)]

use serde::{Deserialize, Serialize};
use std::slice;

#[derive(Serialize, Deserialize)]
struct NostrEvent {
    id: String,
    pubkey: String,
    kind: i32,
    content: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    tags: Vec<Vec<String>>,
}

// host が提供する同期fetch関数
// urlPtr/urlLen: URL文字列
// 戻り値: fetchResultBuf に書き込んだバイト数（失敗時は0）
extern "C" {
    fn host_fetch(url_ptr: *const u8, url_len: u32) -> u32;
}

// host がレスポンスを書き込む共有バッファ（64KB）
static mut FETCH_RESULT_BUF: [u8; 65536] = [0u8; 65536];

#[no_mangle]
pub extern "C" fn fetch_result_ptr() -> *mut u8 {
    unsafe { FETCH_RESULT_BUF.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn fetch_result_cap() -> u32 {
    65536
}

// ─── 標準プラグインインターフェース ──────────────────────────────────────────

static mut ALLOC_BUF: Vec<u8> = Vec::new();
static mut RESULT_BUF: Vec<u8> = Vec::new();

#[no_mangle]
pub extern "C" fn alloc(size: u32) -> *mut u8 {
    unsafe {
        ALLOC_BUF = vec![0u8; size as usize];
        ALLOC_BUF.as_mut_ptr()
    }
}

#[no_mangle]
pub extern "C" fn on_event(ptr: *const u8, size: u32) {
    let input = unsafe { slice::from_raw_parts(ptr, size as usize) };

    let mut event: NostrEvent = match serde_json::from_slice(input) {
        Ok(e) => e,
        Err(_) => {
            unsafe { RESULT_BUF.clear() };
            return;
        }
    };

    // kind=1 のみfetchを試みる
    if event.kind != 1 {
        unsafe { RESULT_BUF = serde_json::to_vec(&event).unwrap_or_default() };
        return;
    }

    let url = b"https://httpbin.org/get";
    let n = unsafe { host_fetch(url.as_ptr(), url.len() as u32) };

    event.content = if n > 0 {
        let body = unsafe {
            std::str::from_utf8(&FETCH_RESULT_BUF[..n as usize]).unwrap_or("")
        };
        let preview = if body.len() > 100 { &body[..100] } else { body };
        format!("[plugin_3/rust] fetch ok: {}...", preview)
    } else {
        "[plugin_3/rust] fetch failed".to_string()
    };

    unsafe {
        RESULT_BUF = serde_json::to_vec(&event).unwrap_or_default();
    }
}

#[no_mangle]
pub extern "C" fn result_ptr() -> *const u8 {
    unsafe {
        if RESULT_BUF.is_empty() {
            std::ptr::null()
        } else {
            RESULT_BUF.as_ptr()
        }
    }
}

#[no_mangle]
pub extern "C" fn result_len() -> u32 {
    unsafe { RESULT_BUF.len() as u32 }
}
