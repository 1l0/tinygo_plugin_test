// worker.js — TinyGoホスト(host.wasm)をWorkerで動かす
//
// 使い方:
//   1. TinyGo付属の wasm_exec.js を同じディレクトリに置く
//      場所: $(tinygo env TINYGOROOT)/targets/wasm_exec.js
//   2. host.wasm をビルド:
//      tinygo build -o host.wasm -target wasm ./host/
//   3. index.html から new Worker('worker.js') で起動

importScripts('wasm_exec.js');  // TinyGo版のwasm_exec.js（通常GoのものはNG）

go = new Go();  // wasm_exec.jsで定義されるグローバル

fetch("host.wasm").then((resp) => resp.arrayBuffer())
.then((bytes) => WebAssembly.instantiate(bytes, go.importObject))
.then((result) => go.run(result.instance));


// メインスレッドからのメッセージを受け取る
self.onmessage = async (e) => {
  const msg = e.data;

  if (msg.type === 'init_host') {
    try {
      await initHost(msg.wasm);
      // host側のmain()がpostMessage({ type: 'ready' })を送るので
      // ここでは何もしない（host側からのメッセージがメインスレッドに届く）
    } catch (err) {
      self.postMessage({ type: 'init_host_error', error: err.toString() });
    }
    return;
  }

  // host.wasmが動いていればTinyGoのonmessageハンドラが直接受け取る
  // （TinyGoがjs.Global().Set("onmessage", ...)で上書きするため、
  //  ここには到達しない）
  console.warn('[worker.js] Unhandled message before host ready:', msg.type);
};
