//go:build tinygo

package main

import (
	"encoding/json"
	"fmt"
	"syscall/js"
)

// NostrEvent はプラグインと共有する型
type NostrEvent struct {
	ID      string     `json:"id"`
	Pubkey  string     `json:"pubkey"`
	Kind    int        `json:"kind"`
	Content string     `json:"content"`
	Tags    [][]string `json:"tags,omitempty"`
}

// Plugin はロード済みWasmプラグインを表す
type Plugin struct {
	onEvent   js.Value
	resultPtr js.Value
	resultLen js.Value
	alloc     js.Value
	memory    js.Value
}

var plugins []*Plugin

func main() {
	fmt.Println("[host] TinyGo host starting")

	js.Global().Set("onmessage", js.FuncOf(handleMessage))

	// 初期化完了をメインスレッドに通知
	js.Global().Call("postMessage", js.ValueOf(map[string]any{
		"type": "ready",
	}))

	// Goルーティンを生かし続ける
	select {}
}

func handleMessage(this js.Value, args []js.Value) any {
	msg := args[0].Get("data")
	msgType := msg.Get("type").String()

	switch msgType {
	case "load_plugin":
		handleLoadPlugin(msg)
	case "on_event":
		handleOnEvent(msg)
	default:
		fmt.Println("[host] unknown message type:", msgType)
	}
	return nil
}

func handleLoadPlugin(msg js.Value) {
	jsUint8Array := msg.Get("wasm")
	length := jsUint8Array.Get("length").Int()
	wasmBytes := make([]byte, length)
	js.CopyBytesToGo(wasmBytes, jsUint8Array)

	fmt.Printf("[host] loading plugin, size=%d bytes\n", length)

	resultCh := make(chan *Plugin, 1)
	errCh := make(chan string, 1)

	jsBytes := js.Global().Get("Uint8Array").New(length)
	js.CopyBytesToJS(jsBytes, wasmBytes)

	var instanceExports js.Value

	noop := js.FuncOf(func(this js.Value, args []js.Value) any { return js.ValueOf(0) })

	randomGetFn := js.FuncOf(func(this js.Value, args []js.Value) any {
		if instanceExports.IsUndefined() {
			return js.ValueOf(0)
		}
		mem := js.Global().Get("Uint8Array").New(
			instanceExports.Get("memory").Get("buffer"),
			args[0].Int(),
			args[1].Int(),
		)
		js.Global().Get("crypto").Call("getRandomValues", mem)
		return js.ValueOf(0)
	})

	// clock_time_get: clockid, precision, retptr -> errno
	// retptrにnanosecondを書き込む
	clockTimeGetFn := js.FuncOf(func(this js.Value, args []js.Value) any {
		if instanceExports.IsUndefined() || len(args) < 3 {
			return js.ValueOf(0)
		}
		retPtr := args[2].Int()
		nowMs := js.Global().Get("Date").New().Call("getTime").Int()
		nowNsLo := (nowMs * 1_000_000) & 0x7FFFFFFF
		mem := js.Global().Get("DataView").New(instanceExports.Get("memory").Get("buffer"))
		mem.Call("setUint32", retPtr, nowNsLo, true)
		mem.Call("setUint32", retPtr+4, 0, true)
		return js.ValueOf(0)
	})

	wasiStub := js.Global().Get("Object").New()
	wasiStub.Set("fd_write", noop)
	wasiStub.Set("proc_exit", noop)
	wasiStub.Set("clock_time_get", clockTimeGetFn)
	wasiStub.Set("args_sizes_get", noop)
	wasiStub.Set("args_get", noop)
	wasiStub.Set("random_get", randomGetFn)

	importObj := js.Global().Get("Object").New()
	importObj.Set("wasi_snapshot_preview1", wasiStub)

	thenFn := js.FuncOf(func(this js.Value, args []js.Value) any {
		result := args[0]
		instance := result.Get("instance")
		exports := instance.Get("exports")

		instanceExports = exports

		p := &Plugin{
			alloc:     exports.Get("alloc"),
			onEvent:   exports.Get("on_event"),
			resultPtr: exports.Get("result_ptr"),
			resultLen: exports.Get("result_len"),
			memory:    exports.Get("memory"),
		}
		resultCh <- p
		return nil
	})

	catchFn := js.FuncOf(func(this js.Value, args []js.Value) any {
		e := args[0]
		msg := e.Get("message")
		if msg.IsUndefined() {
			errCh <- e.String()
		} else {
			errCh <- msg.String()
		}
		return nil
	})

	js.Global().Get("WebAssembly").Call("instantiate", jsBytes, importObj).
		Call("then", thenFn).
		Call("catch", catchFn)

	select {
	case p := <-resultCh:
		plugins = append(plugins, p)
		thenFn.Release()
		catchFn.Release()
		noop.Release()
		randomGetFn.Release()
		clockTimeGetFn.Release()
		fmt.Println("[host] plugin loaded successfully")
		js.Global().Call("postMessage", js.ValueOf(map[string]any{
			"type":  "load_plugin_ok",
			"index": len(plugins) - 1,
		}))
	case errMsg := <-errCh:
		thenFn.Release()
		catchFn.Release()
		noop.Release()
		randomGetFn.Release()
		clockTimeGetFn.Release()
		fmt.Println("[host] plugin load error:", errMsg)
		js.Global().Call("postMessage", js.ValueOf(map[string]any{
			"type":  "load_plugin_error",
			"error": errMsg,
		}))
	}
}

func handleOnEvent(msg js.Value) {
	if len(plugins) == 0 {
		js.Global().Call("postMessage", js.ValueOf(map[string]any{
			"type":  "on_event_error",
			"error": "no plugin loaded",
		}))
		return
	}

	eventStr := msg.Get("event").String()
	var event NostrEvent
	if err := json.Unmarshal([]byte(eventStr), &event); err != nil {
		js.Global().Call("postMessage", js.ValueOf(map[string]any{
			"type":  "on_event_error",
			"error": err.Error(),
		}))
		return
	}

	// 全プラグインにイベントを通す（パイプライン）
	current := event
	for i, p := range plugins {
		result, err := callPlugin(p, current)
		if err != nil {
			fmt.Printf("[host] plugin[%d] error: %v\n", i, err)
			continue
		}
		if result != nil {
			current = *result
		}
	}

	output, _ := json.Marshal(current)
	js.Global().Call("postMessage", js.ValueOf(map[string]any{
		"type":  "on_event_ok",
		"event": string(output),
	}))
}

func callPlugin(p *Plugin, event NostrEvent) (*NostrEvent, error) {
	// 1. シリアライズ
	input, err := json.Marshal(event)
	if err != nil {
		return nil, err
	}

	// 2. プラグインのメモリにallocしてコピー
	allocResult := p.alloc.Invoke(len(input))
	ptr := allocResult.Int()

	mem := js.Global().Get("Uint8Array").New(
		p.memory.Get("buffer"),
		ptr,
		len(input),
	)
	js.CopyBytesToJS(mem, input)

	// 3. on_event呼び出し
	p.onEvent.Invoke(ptr, len(input))

	// 4. 結果を読み出す
	outPtr := p.resultPtr.Invoke().Int()
	outLen := p.resultLen.Invoke().Int()

	if outLen == 0 {
		return nil, nil
	}

	outBuf := make([]byte, outLen)
	outMem := js.Global().Get("Uint8Array").New(
		p.memory.Get("buffer"),
		outPtr,
		outLen,
	)
	js.CopyBytesToGo(outBuf, outMem)

	// 5. デシリアライズ
	var result NostrEvent
	if err := json.Unmarshal(outBuf, &result); err != nil {
		return nil, fmt.Errorf("unmarshal: %w", err)
	}
	return &result, nil
}
