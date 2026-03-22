//go:build tinygo

// NIP-A5サンプルプラグイン
// kind:1のイベントを最新10件取得してdisplay()で表示する。
// パラメータ: なし（リレーはホスト側で指定）

package main

import "unsafe"

// ─── nostr.* ホストAPI ────────────────────────────────────────────────────────

//go:wasmimport nostr req_new
func nostr_req_new() int32

//go:wasmimport nostr req_add_kind
func nostr_req_add_kind(req int32, kind int32)

//go:wasmimport nostr req_set_limit
func nostr_req_set_limit(req int32, limit int32)

//go:wasmimport nostr req_close_on_eose
func nostr_req_close_on_eose(req int32)

//go:wasmimport nostr subscribe
func nostr_subscribe(req int32) int32

//go:wasmimport nostr event_get_kind
func nostr_event_get_kind(event int32) int32

//go:wasmimport nostr event_get_content
func nostr_event_get_content(event int32) int32

//go:wasmimport nostr event_get_pubkey_hex
func nostr_event_get_pubkey_hex(event int32) int32

//go:wasmimport nostr display
func nostr_display(event int32)

//go:wasmimport nostr log
func nostr_log(ptr *byte, len int32)

//go:wasmimport nostr drop
func nostr_drop(handle int32)

// ─── メモリ管理 ───────────────────────────────────────────────────────────────

var bumpBuf [65536]byte
var bumpOffset int

//export alloc
func alloc(size int32) *byte {
	ptr := &bumpBuf[bumpOffset]
	bumpOffset += int(size)
	return ptr
}

// ─── ホスト文字列の読み出し ───────────────────────────────────────────────────
// ホストが返すポインタは [u32_be length][UTF-8 bytes] 形式

func readHostString(ptr int32) string {
	if ptr == 0 {
		return ""
	}
	// 先頭4バイトをu32_beとして読む
	header := unsafe.Slice((*byte)(unsafe.Pointer(uintptr(ptr))), 4)
	length := int(header[0])<<24 | int(header[1])<<16 | int(header[2])<<8 | int(header[3])
	if length == 0 {
		return ""
	}
	data := unsafe.Slice((*byte)(unsafe.Pointer(uintptr(ptr)+4)), length)
	return string(data)
}

// ─── ログヘルパー ─────────────────────────────────────────────────────────────

func logMsg(msg string) {
	b := []byte(msg)
	nostr_log(unsafe.SliceData(b), int32(len(b)))
}

// ─── エントリポイント ─────────────────────────────────────────────────────────

//export run
func run(paramsPtr int32) {
	logMsg("NIP-A5 plugin: run() called")

	// kind:1を最新10件取得するリクエストを作成
	req := nostr_req_new()
	nostr_req_add_kind(req, 1)
	nostr_req_set_limit(req, 10)
	nostr_req_close_on_eose(req)

	sub := nostr_subscribe(req)
	logMsg("NIP-A5 plugin: subscribed, waiting for events...")
	_ = sub
}

// on_event はリレーからイベントが届くたびに呼ばれる
//
//export on_event
func on_event(subHandle int32, eventHandle int32, eosed int32) {
	kind := nostr_event_get_kind(eventHandle)
	contentPtr := nostr_event_get_content(eventHandle)
	content := readHostString(contentPtr)

	pubkeyPtr := nostr_event_get_pubkey_hex(eventHandle)
	pubkey := readHostString(pubkeyPtr)
	if len(pubkey) > 16 {
		pubkey = pubkey[:16] + "..."
	}

	msg := "kind:" + itoa(int(kind)) + " pubkey:" + pubkey + " content:" + truncate(content, 80)
	logMsg(msg)

	// UIにレンダリング
	nostr_display(eventHandle)

	nostr_drop(eventHandle)
}

// on_eose はEOSE受信時に呼ばれる
//
//export on_eose
func on_eose(subHandle int32) {
	logMsg("NIP-A5 plugin: EOSE received")
}

// ─── ユーティリティ ───────────────────────────────────────────────────────────

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	buf := [20]byte{}
	pos := len(buf)
	neg := n < 0
	if neg {
		n = -n
	}
	for n > 0 {
		pos--
		buf[pos] = byte('0' + n%10)
		n /= 10
	}
	if neg {
		pos--
		buf[pos] = '-'
	}
	return string(buf[pos:])
}

func truncate(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return s[:max] + "..."
}

func main() {}
