.PHONY: plugin_1 plugin_2 plugin_3 host all

host:
	tinygo build -o web/public/host.wasm -target wasm ./host/

plugin_1: host
	tinygo build -o web/public/plugin_1.wasm -target wasi ./plugin_1/

plugin_2: host
	tinygo build -o web/public/plugin_2.wasm -target wasi ./plugin_2/

plugin_3: host
	cargo build --manifest-path plugin_3/Cargo.toml --target wasm32-wasip1 --release
	cp plugin_3/target/wasm32-wasip1/release/plugin_3.wasm web/public/plugin_3.wasm

all: host plugin_1 plugin_2 plugin_3
