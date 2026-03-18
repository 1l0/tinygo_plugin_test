.PHONY: dev build_plugin

dev: web/host.wasm build_plugin
	serve web/

web/host.wasm:
	tinygo build -o web/host.wasm -target wasm ./host/

build_plugin:
	tinygo build -o web/plugin.wasm -target wasi ./plugin/