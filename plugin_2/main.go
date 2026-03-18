//go:build tinygo

package main

import (
	"encoding/json"
	"unsafe"
)

// host_fetch はhostが提供するインポート関数。
// urlPtr/urlLen: fetchするURLのバイト列
// 戻り値: レスポンスボディがhostによってfetchResultBufに書き込まれる。
// 成功時は書き込まれたバイト数、失敗時は0を返す。
//
//go:wasmimport env host_fetch
func host_fetch(urlPtr *byte, urlLen uint32) uint32

// fetchResultBuf はhostがレスポンスを書き込むための共有バッファ
var fetchResultBuf [65536]byte

//export fetch_result_ptr
func fetch_result_ptr() *byte {
	return &fetchResultBuf[0]
}

//export fetch_result_cap
func fetch_result_cap() uint32 {
	return uint32(len(fetchResultBuf))
}

// ─── 標準的なプラグインインターフェース ───────────────────────────────────────

type NostrEvent struct {
	ID      string     `json:"id"`
	Pubkey  string     `json:"pubkey"`
	Kind    int        `json:"kind"`
	Content string     `json:"content"`
	Tags    [][]string `json:"tags,omitempty"`
}

//export alloc
func alloc(size uint32) *byte {
	buf := make([]byte, size)
	return &buf[0]
}

var resultBuf []byte

//export on_event
func on_event(ptr *byte, size uint32) {
	input := unsafe.Slice(ptr, size)

	var event NostrEvent
	if err := json.Unmarshal(input, &event); err != nil {
		resultBuf = []byte{}
		return
	}

	// kind=1のイベントのみfetchを試みる
	if event.Kind != 1 {
		output, _ := json.Marshal(event)
		resultBuf = output
		return
	}

	// https://httpbin.org/get をfetchしてステータスをcontentに付加する
	url := "https://httpbin.org/get"
	n := host_fetch(unsafe.SliceData([]byte(url)), uint32(len(url)))

	if n > 0 {
		body := string(fetchResultBuf[:n])
		// レスポンスの先頭100文字だけcontentに付加
		preview := body
		if len(preview) > 100 {
			preview = preview[:100] + "..."
		}
		event.Content = "[plugin_2] fetch ok: " + preview
	} else {
		event.Content = "[plugin_2] fetch failed"
	}

	output, err := json.Marshal(event)
	if err != nil {
		resultBuf = []byte{}
		return
	}
	resultBuf = output
}

//export result_ptr
func result_ptr() *byte {
	if len(resultBuf) == 0 {
		return nil
	}
	return &resultBuf[0]
}

//export result_len
func result_len() uint32 {
	return uint32(len(resultBuf))
}

func main() {}
