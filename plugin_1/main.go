//go:build tinygo

package main

import (
	"encoding/json"
	"unsafe"
)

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

	// プラグインのロジック: kind=1ならcontentに [plugin] プレフィックスを付ける
	if event.Kind == 1 {
		event.Content = "[plugin] " + event.Content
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
