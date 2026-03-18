# nostr-plugin-test

TinyGoホスト + Wasmプラグインシステムのテストハーネス

## ファイル構成

```
host/main.go        — TinyGoホスト（Worker内で動く）
plugin/main.go      — サンプルプラグイン（kind:1のcontentに[plugin]を付ける）
web/index.html      — テストUI
web/worker.js       — WorkerスクリプトA（TinyGoホストを動かす）
```

## ビルド手順

### 前提
- TinyGo 0.31以降がインストール済み

### プラグインをビルド
```bash
tinygo build -o web/plugin.wasm -target wasm ./plugin/
```

### ホストをビルド
```bash
tinygo build -o web/host.wasm -target wasm ./host/
```

### wasm_exec.jsをコピー（TinyGo版、重要）
```bash
cp $(tinygo env TINYGOROOT)/targets/wasm_exec.js web/
```

通常Goのwasm_exec.jsは使えない（APIが異なる）

## 起動

### ローカルサーバーが必要（file://では動かない）
```bash
# Python
python3 -m http.server 8080 --directory web/

# Go
cd web && go run -mod=mod golang.org/x/tools/cmd/godoc@latest
# または
npx serve web/
```

ブラウザで http://localhost:8080 を開く

## テスト手順

### 実機テスト（host.wasm + plugin.wasm使用）
1. ブラウザで index.html を開く
2. host.wasm をドロップ
3. plugin.wasm をドロップ
4. Nostr EventのJSONを入力して「Send to Plugin」
5. ログでイベントの変換を確認

### Mock Mode（wasmなしで動作確認）
1. 「Mock Mode」ボタンをクリック
2. plugin.wasm をドロップ（オプション）
3. イベントを送信してプラグインパイプラインを確認

## 既知の注意点

### uint64の戻り値
JavaScriptのNumberは53bit精度のため、
on_eventの戻り値にuint64のパッキングを使うと上位ビットが壊れる可能性がある。
このサンプルではresult_ptr()/result_len()をグローバル変数経由で返す方式を採用。

### WebAssembly.instantiateのimportObject
TinyGoでビルドしたWasmプラグインは、
デフォルトでいくつかのimportを要求する可能性がある（env.* など）。
その場合はinstantiateのimportObjectに適切なスタブを渡す必要がある。

### encoding/jsonとTinyGo
TinyGoではreflectベースのjson処理が制限されることがある。
問題が起きた場合はtinygo向けのjsonライブラリ（encoding/json互換）を検討:
- https://github.com/bytedance/sonic（要確認）
- 手動のjsonパーサー
