importScripts('wasm_exec.js');  // TinyGo版のwasm_exec.js

const go = new Go();

// wasi_snapshot_preview1 の Proxy スタブ
// 未知の関数名でも自動的に noop (return 0) で応答する
function makeWasiProxy(memory) {
  return new Proxy({}, {
    get(_, name) {
      return (...args) => {
        // console.debug('[wasi]', name, args);
        return 0;
      };
    }
  });
}

// host (TinyGo) から呼ばれるプラグインinstantiate関数
// importObjectに wasi_snapshot_preview1 Proxy と env.host_fetch を注入する
self.instantiate_plugin = function(wasmBytes, hostFetchFn) {
  const wasiStub = makeWasiProxy();

  const importObject = {
    wasi_snapshot_preview1: wasiStub,
    env: {
      host_fetch: hostFetchFn,
    },
  };

  return WebAssembly.instantiate(wasmBytes, importObject);
};

fetch("host.wasm")
  .then((resp) => resp.arrayBuffer())
  .then((bytes) => WebAssembly.instantiate(bytes, go.importObject))
  .then((result) => go.run(result.instance))
  .catch((err) => {
    self.postMessage({ type: 'init_host_error', error: err.toString() });
  });
