.PHONY: plugin_1 plugin_2 host all

host:
	tinygo build -o web/public/host.wasm -target wasm ./host/

plugin_1: host
	tinygo build -o web/public/plugin_1.wasm -target wasi ./plugin_1/

plugin_2: host
	tinygo build -o web/public/plugin_2.wasm -target wasi ./plugin_2/

all: host plugin_1 plugin_2
