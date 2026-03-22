//go:build tinygo

package main

import (
	"fmt"
	"syscall/js"
)

// NipA5Plugin はNIP-A5仕様のWasmプラグインを表す
type NipA5Plugin struct {
	run     js.Value
	onEvent js.Value
	onEose  js.Value
	alloc   js.Value
	memory  js.Value
}

var plugins []*NipA5Plugin

func main() {
	fmt.Println("[host] TinyGo host starting")

	js.Global().Set("onmessage", js.FuncOf(handleMessage))

	js.Global().Call("postMessage", js.ValueOf(map[string]any{
		"type": "ready",
	}))

	select {}
}

func handleMessage(this js.Value, args []js.Value) any {
	msg := args[0].Get("data")
	switch msg.Get("type").String() {
	case "load_plugin":
		handleLoadPlugin(msg)
	case "run_plugin":
		handleRunPlugin(msg)
	default:
		fmt.Println("[host] unknown message type:", msg.Get("type").String())
	}
	return nil
}

func handleLoadPlugin(msg js.Value) {
	jsUint8Array := msg.Get("wasm")
	length := jsUint8Array.Get("length").Int()
	wasmBytes := make([]byte, length)
	js.CopyBytesToGo(wasmBytes, jsUint8Array)

	relayUrl := msg.Get("relay_url").String()
	if relayUrl == "" {
		relayUrl = "wss://relay.damus.io"
	}

	fmt.Printf("[host] loading NIP-A5 plugin, size=%d bytes, relay=%s\n", length, relayUrl)

	resultCh := make(chan *NipA5Plugin, 1)
	errCh := make(chan string, 1)

	jsBytes := js.Global().Get("Uint8Array").New(length)
	js.CopyBytesToJS(jsBytes, wasmBytes)

	thenFn := js.FuncOf(func(this js.Value, args []js.Value) any {
		exports := args[0].Get("instance").Get("exports")
		resultCh <- &NipA5Plugin{
			run:     exports.Get("run"),
			onEvent: exports.Get("on_event"),
			onEose:  exports.Get("on_eose"),
			alloc:   exports.Get("alloc"),
			memory:  exports.Get("memory"),
		}
		return nil
	})

	catchFn := js.FuncOf(func(this js.Value, args []js.Value) any {
		e := args[0]
		if m := e.Get("message"); !m.IsUndefined() {
			errCh <- m.String()
		} else {
			errCh <- e.String()
		}
		return nil
	})

	js.Global().Call("instantiate_nip_a5_plugin", jsBytes, js.ValueOf(relayUrl)).
		Call("then", thenFn).
		Call("catch", catchFn)

	select {
	case p := <-resultCh:
		thenFn.Release()
		catchFn.Release()
		plugins = append(plugins, p)
		idx := len(plugins) - 1
		fmt.Printf("[host] NIP-A5 plugin[%d] loaded\n", idx)
		js.Global().Call("postMessage", js.ValueOf(map[string]any{
			"type":  "load_plugin_ok",
			"index": idx,
		}))
	case errMsg := <-errCh:
		thenFn.Release()
		catchFn.Release()
		fmt.Println("[host] plugin load error:", errMsg)
		js.Global().Call("postMessage", js.ValueOf(map[string]any{
			"type":  "load_plugin_error",
			"error": errMsg,
		}))
	}
}

func handleRunPlugin(msg js.Value) {
	if len(plugins) == 0 {
		js.Global().Call("postMessage", js.ValueOf(map[string]any{
			"type":  "run_plugin_error",
			"error": "no plugin loaded",
		}))
		return
	}

	idx := len(plugins) - 1
	if !msg.Get("index").IsUndefined() {
		idx = msg.Get("index").Int()
	}
	if idx < 0 || idx >= len(plugins) {
		js.Global().Call("postMessage", js.ValueOf(map[string]any{
			"type":  "run_plugin_error",
			"error": fmt.Sprintf("invalid plugin index: %d", idx),
		}))
		return
	}

	p := plugins[idx]
	if p.run.IsUndefined() || p.run.IsNull() {
		js.Global().Call("postMessage", js.ValueOf(map[string]any{
			"type":  "run_plugin_error",
			"error": "plugin does not export 'run'",
		}))
		return
	}

	paramsJSON := msg.Get("params")
	if paramsJSON.IsUndefined() || paramsJSON.IsNull() {
		paramsPtr := p.alloc.Invoke(0)
		p.run.Invoke(paramsPtr)
	} else {
		ptrVal := js.Global().Call("build_nip_a5_params", js.ValueOf(idx), paramsJSON)
		p.run.Invoke(ptrVal)
	}

	fmt.Printf("[host] plugin[%d] run() called\n", idx)
	js.Global().Call("postMessage", js.ValueOf(map[string]any{
		"type":  "run_plugin_ok",
		"index": idx,
	}))
}
