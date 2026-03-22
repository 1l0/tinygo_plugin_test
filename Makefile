.PHONY: all host run plugin_nip_a5

all: host plugin_nip_a5

host: web/public/wasm_exec.js
	tinygo build -o web/public/host.wasm -target wasm ./host/

web/public/wasm_exec.js:
	cp $(shell tinygo env TINYGOROOT)/targets/wasm_exec.js web/public/

plugin_nip_a5: host
	tinygo build -o web/public/plugin_nip_a5.wasm -target wasi ./plugin_nip_a5/

run:
	cd web && npm run dev
