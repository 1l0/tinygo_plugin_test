// worker.js — TinyGoホスト(host.wasm)をWorkerで動かす
//
// 使い方:
//   1. TinyGo付属の wasm_exec.js を同じディレクトリに置く
//      場所: $(tinygo env TINYGOROOT)/targets/wasm_exec.js
//   2. host.wasm をビルド:
//      tinygo build -o host.wasm -target wasm ./host/
//   3. index.html から new Worker('worker.js') で起動

importScripts('wasm_exec.js');  // TinyGo版のwasm_exec.js（通常GoのものはNG）

const go = new Go();  // wasm_exec.jsで定義されるグローバル

// host.wasmを起動する。go.run()が完了するとTinyGoのmain()が走り、
// js.Global().Set("onmessage", ...) でWorkerのonmessageが上書きされる。
// そのためここではself.onmessageを定義しない。
fetch("host.wasm")
  .then((resp) => resp.arrayBuffer())
  .then((bytes) => WebAssembly.instantiate(bytes, go.importObject))
  .then((result) => go.run(result.instance))
  .catch((err) => {
    self.postMessage({ type: 'init_host_error', error: err.toString() });
  });
