.PHONY: host plugins plugin_1 plugin_2 plugin_3

host: web/public/wasm_exec.js
	tinygo build -o web/public/host.wasm -target wasm ./host/

web/public/wasm_exec.js :
	cp $(tinygo env TINYGOROOT)/targets/wasm_exec.js web/public/

run:
	cd web && npm run dev

plugins: plugin_1 plugin_2 plugin_3

plugin_1: host
	tinygo build -o web/public/plugin_1.wasm -target wasi ./plugin_1/

plugin_2: host
	tinygo build -o web/public/plugin_2.wasm -target wasi ./plugin_2/

plugin_3: host
	cargo build --manifest-path plugin_3/Cargo.toml --target wasm32-wasip1 --release
	cp plugin_3/target/wasm32-wasip1/release/plugin_3.wasm web/public/plugin_3.wasm
