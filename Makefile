.PHONY: plugin_1

plugin_1: web/public/host.wasm
	tinygo build -o web/public/plugin_1.wasm -target wasi ./plugin_1/

plugin_2: web/public/host.wasm
	tinygo build -o web/public/plugin_2.wasm -target wasi ./plugin_2/

web/public/host.wasm:
	tinygo build -o web/public/host.wasm -target wasm ./host/