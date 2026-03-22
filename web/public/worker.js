importScripts('wasm_exec.js');

const go = new Go();

// ─── WASIスタブ ───────────────────────────────────────────────────────────────
function makeWasiProxy() {
  return new Proxy({}, { get(_, name) { return (...args) => 0; } });
}

// ─── ハンドル管理 ─────────────────────────────────────────────────────────────
let _nextHandle = 1;
const handles = new Map();

function allocHandle(type, data) {
  const h = _nextHandle++;
  handles.set(h, { type, data });
  return h;
}

function getHandle(h) { return handles.get(h); }

function dropHandle(h) {
  const entry = handles.get(h);
  if (!entry) return;
  if (entry.type === 'sub') {
    const { ws, subId } = entry.data;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(['CLOSE', subId]));
  }
  if (entry.type === 'list') {
    for (const eh of entry.data.events) dropHandle(eh);
  }
  handles.delete(h);
}

// ─── 文字列ヘルパー ───────────────────────────────────────────────────────────
// ホスト→プラグイン: [u32_be length][UTF-8 bytes] をWasmメモリに書き込む
function writeHostString(exports, str) {
  const enc = new TextEncoder().encode(str);
  const ptr = exports.alloc(4 + enc.length);
  const mem = new Uint8Array(exports.memory.buffer, ptr, 4 + enc.length);
  mem[0] = (enc.length >>> 24) & 0xff;
  mem[1] = (enc.length >>> 16) & 0xff;
  mem[2] = (enc.length >>>  8) & 0xff;
  mem[3] = (enc.length       ) & 0xff;
  mem.set(enc, 4);
  return ptr;
}

// 32バイトバイナリ (hex文字列から変換)
function writeHostBin32(exports, hexStr) {
  const ptr = exports.alloc(32);
  const mem = new Uint8Array(exports.memory.buffer, ptr, 32);
  for (let i = 0; i < 32; i++) mem[i] = parseInt(hexStr.slice(i * 2, i * 2 + 2), 16) || 0;
  return ptr;
}

// プラグイン→ホスト: (ptr, len) から文字列を読む
function readGuestString(memory, ptr, len) {
  return new TextDecoder().decode(new Uint8Array(memory.buffer, ptr, len));
}

// ─── パラメータバッファ構築 ───────────────────────────────────────────────────
function buildParamsBuffer(exports, params) {
  let size = 0;
  for (const p of params) {
    switch (p.type) {
      case 'public_key': size += 32; break;
      case 'event': case 'number': case 'timestamp': size += 4; break;
      case 'string': case 'relay':
        size += 4 + new TextEncoder().encode(p.value || '').length; break;
    }
  }
  const ptr = exports.alloc(size || 1);
  const view = new DataView(exports.memory.buffer, ptr, size);
  let offset = 0;
  for (const p of params) {
    switch (p.type) {
      case 'public_key': {
        const hex = p.value || '0'.repeat(64);
        const arr = new Uint8Array(exports.memory.buffer, ptr + offset, 32);
        for (let i = 0; i < 32; i++) arr[i] = parseInt(hex.slice(i*2, i*2+2), 16) || 0;
        offset += 32; break;
      }
      case 'event': case 'number': case 'timestamp':
        view.setInt32(offset, p.value || 0, false); offset += 4; break;
      case 'string': case 'relay': {
        const enc = new TextEncoder().encode(p.value || '');
        view.setUint32(offset, enc.length, false); offset += 4;
        new Uint8Array(exports.memory.buffer, ptr + offset, enc.length).set(enc);
        offset += enc.length; break;
      }
    }
  }
  return ptr;
}

// ─── nostr.* API ─────────────────────────────────────────────────────────────
function makeNostrAPI(exportsRef, relayUrl) {
  const wsPool = new Map();
  let subCounter = 0;

  function getWS(url) {
    const existing = wsPool.get(url);
    if (existing && existing.readyState <= WebSocket.OPEN) return existing;
    const ws = new WebSocket(url);
    wsPool.set(url, ws);
    return ws;
  }

  // exportsRef() で最新のexportsを取得
  const ex = () => exportsRef();

  return {
    req_new() {
      return allocHandle('req', { filters: [{}], relays: [], closeOnEose: false });
    },
    req_add_author(r, p) {
      const e = getHandle(r); if (!e) return;
      const mem = new Uint8Array(ex().memory.buffer, p, 32);
      const hex = Array.from(mem).map(b => b.toString(16).padStart(2,'0')).join('');
      const f = e.data.filters[0];
      (f.authors = f.authors || []).push(hex);
    },
    req_add_author_hex(r, p) {
      const e = getHandle(r); if (!e) return;
      const f = e.data.filters[0];
      (f.authors = f.authors || []).push(readGuestString(ex().memory, p, 64));
    },
    req_add_id(r, p) {
      const e = getHandle(r); if (!e) return;
      const mem = new Uint8Array(ex().memory.buffer, p, 32);
      const hex = Array.from(mem).map(b => b.toString(16).padStart(2,'0')).join('');
      const f = e.data.filters[0];
      (f.ids = f.ids || []).push(hex);
    },
    req_add_id_hex(r, p) {
      const e = getHandle(r); if (!e) return;
      const f = e.data.filters[0];
      (f.ids = f.ids || []).push(readGuestString(ex().memory, p, 64));
    },
    req_add_kind(r, k) {
      const e = getHandle(r); if (!e) return;
      const f = e.data.filters[0];
      (f.kinds = f.kinds || []).includes(k) || (f.kinds = f.kinds || []).push(k);
    },
    req_add_tag(r, tp, tl, vp, vl) {
      const e = getHandle(r); if (!e) return;
      const key = '#' + readGuestString(ex().memory, tp, tl);
      const val = readGuestString(ex().memory, vp, vl);
      const f = e.data.filters[0];
      (f[key] = f[key] || []).includes(val) || f[key].push(val);
    },
    req_add_tag_bin32(r, tp, vp) {
      const e = getHandle(r); if (!e) return;
      const key = '#' + readGuestString(ex().memory, tp, 1);
      const mem = new Uint8Array(ex().memory.buffer, vp, 32);
      const hex = Array.from(mem).map(b => b.toString(16).padStart(2,'0')).join('');
      const f = e.data.filters[0];
      (f[key] = f[key] || []).includes(hex) || f[key].push(hex);
    },
    req_set_limit(r, l)    { const e = getHandle(r); if (e) e.data.filters[0].limit = l; },
    req_set_since(r, t)    { const e = getHandle(r); if (e) e.data.filters[0].since = t; },
    req_set_until(r, t)    { const e = getHandle(r); if (e) e.data.filters[0].until = t; },
    req_set_search(r, p, l){ const e = getHandle(r); if (e) e.data.filters[0].search = readGuestString(ex().memory, p, l); },
    req_add_relay(r, p, l) { const e = getHandle(r); if (e) e.data.relays.push(readGuestString(ex().memory, p, l)); },
    req_close_on_eose(r)   { const e = getHandle(r); if (e) e.data.closeOnEose = true; },

    subscribe(r) {
      const entry = getHandle(r); if (!entry) return 0;
      const { filters, relays, closeOnEose } = entry.data;
      dropHandle(r);

      const subId = 'nip-a5-' + (subCounter++);
      const targetRelays = relays.length > 0 ? relays : [relayUrl];
      const subHandle = allocHandle('sub', { subId, ws: null, closeOnEose });

      for (const url of targetRelays) {
        const ws = getWS(url);
        const subEntry = getHandle(subHandle);
        if (subEntry) subEntry.data.ws = ws;

        const sendReq = () => ws.send(JSON.stringify(['REQ', subId, ...filters]));
        ws.readyState === WebSocket.OPEN ? sendReq() : ws.addEventListener('open', sendReq, { once: true });

        ws.addEventListener('message', (ev) => {
          let msg; try { msg = JSON.parse(ev.data); } catch { return; }
          if (!Array.isArray(msg)) return;

          if (msg[0] === 'EVENT' && msg[1] === subId) {
            const eh = allocHandle('event', msg[2]);
            ex().on_event?.(subHandle, eh, 0);
          } else if (msg[0] === 'EOSE' && msg[1] === subId) {
            ex().on_eose?.(subHandle);
            if (closeOnEose) { ws.send(JSON.stringify(['CLOSE', subId])); dropHandle(subHandle); }
          }
        });
      }
      return subHandle;
    },

    event_get_id(e)         { const h = getHandle(e); return h ? writeHostBin32(ex(), h.data.id || '0'.repeat(64)) : 0; },
    event_get_id_hex(e)     { const h = getHandle(e); return h ? writeHostString(ex(), h.data.id || '') : 0; },
    event_get_pubkey(e)     { const h = getHandle(e); return h ? writeHostBin32(ex(), h.data.pubkey || '0'.repeat(64)) : 0; },
    event_get_pubkey_hex(e) { const h = getHandle(e); return h ? writeHostString(ex(), h.data.pubkey || '') : 0; },
    event_get_kind(e)       { const h = getHandle(e); return h ? (h.data.kind || 0) : 0; },
    event_get_created_at(e) { const h = getHandle(e); return h ? (h.data.created_at || 0) : 0; },
    event_get_content(e)    { const h = getHandle(e); return h ? writeHostString(ex(), h.data.content || '') : 0; },
    event_get_tag_count(e)  { const h = getHandle(e); return h ? (h.data.tags || []).length : 0; },
    event_get_tag_item_count(e, ti) {
      const h = getHandle(e); if (!h) return 0;
      const tags = h.data.tags || []; return ti < tags.length ? tags[ti].length : 0;
    },
    event_get_tag_item(e, ti, ii) {
      const h = getHandle(e); if (!h) return 0;
      const tag = (h.data.tags || [])[ti]; return tag && ii < tag.length ? writeHostString(ex(), tag[ii]) : 0;
    },
    event_get_tag_item_bin32(e, ti, ii) {
      const h = getHandle(e); if (!h) return 0;
      const tag = (h.data.tags || [])[ti]; if (!tag || ii >= tag.length) return 0;
      return /^[0-9a-f]{64}$/i.test(tag[ii]) ? writeHostBin32(ex(), tag[ii]) : 0;
    },
    event_get_tag_item_by_name(e, np, nl, ii) {
      const h = getHandle(e); if (!h) return 0;
      const name = readGuestString(ex().memory, np, nl);
      const tag = (h.data.tags || []).find(t => t[0] === name);
      return tag && ii < tag.length ? writeHostString(ex(), tag[ii]) : 0;
    },
    event_get_tag_item_by_name_bin32(e, np, nl, ii) {
      const h = getHandle(e); if (!h) return 0;
      const name = readGuestString(ex().memory, np, nl);
      const tag = (h.data.tags || []).find(t => t[0] === name);
      if (!tag || ii >= tag.length) return 0;
      return /^[0-9a-f]{64}$/i.test(tag[ii]) ? writeHostBin32(ex(), tag[ii]) : 0;
    },

    display(e) {
      const h = getHandle(e); if (!h) return;
      self.postMessage({ type: 'nip_a5_display', event: h.data });
    },
    log(p, l) {
      const msg = readGuestString(ex().memory, p, l);
      console.log('[nip-a5]', msg);
      self.postMessage({ type: 'nip_a5_log', message: msg });
    },
    drop(h) { dropHandle(h); },
  };
}

// ─── NIP-A5プラグインのinstantiate ───────────────────────────────────────────
const nipA5Exports = [];

self.instantiate_nip_a5_plugin = function(wasmBytes, relayUrl) {
  let pluginExports = null;
  const api = makeNostrAPI(() => pluginExports, relayUrl);

  const importObject = {
    wasi_snapshot_preview1: makeWasiProxy(),
    env: {},
    nostr: {
      req_new:                          () => api.req_new(),
      req_add_author:                   (r,p) => api.req_add_author(r,p),
      req_add_author_hex:               (r,p) => api.req_add_author_hex(r,p),
      req_add_id:                       (r,p) => api.req_add_id(r,p),
      req_add_id_hex:                   (r,p) => api.req_add_id_hex(r,p),
      req_add_kind:                     (r,k) => api.req_add_kind(r,k),
      req_add_tag:                      (r,tp,tl,vp,vl) => api.req_add_tag(r,tp,tl,vp,vl),
      req_add_tag_bin32:                (r,tp,vp) => api.req_add_tag_bin32(r,tp,vp),
      req_set_limit:                    (r,l) => api.req_set_limit(r,l),
      req_set_since:                    (r,t) => api.req_set_since(r,t),
      req_set_until:                    (r,t) => api.req_set_until(r,t),
      req_set_search:                   (r,p,l) => api.req_set_search(r,p,l),
      req_add_relay:                    (r,p,l) => api.req_add_relay(r,p,l),
      req_close_on_eose:                (r) => api.req_close_on_eose(r),
      subscribe:                        (r) => api.subscribe(r),
      event_get_id:                     (e) => api.event_get_id(e),
      event_get_id_hex:                 (e) => api.event_get_id_hex(e),
      event_get_pubkey:                 (e) => api.event_get_pubkey(e),
      event_get_pubkey_hex:             (e) => api.event_get_pubkey_hex(e),
      event_get_kind:                   (e) => api.event_get_kind(e),
      event_get_created_at:             (e) => api.event_get_created_at(e),
      event_get_content:                (e) => api.event_get_content(e),
      event_get_tag_count:              (e) => api.event_get_tag_count(e),
      event_get_tag_item_count:         (e,i) => api.event_get_tag_item_count(e,i),
      event_get_tag_item:               (e,ti,ii) => api.event_get_tag_item(e,ti,ii),
      event_get_tag_item_bin32:         (e,ti,ii) => api.event_get_tag_item_bin32(e,ti,ii),
      event_get_tag_item_by_name:       (e,np,nl,ii) => api.event_get_tag_item_by_name(e,np,nl,ii),
      event_get_tag_item_by_name_bin32: (e,np,nl,ii) => api.event_get_tag_item_by_name_bin32(e,np,nl,ii),
      display:                          (e) => api.display(e),
      log:                              (p,l) => api.log(p,l),
      drop:                             (h) => api.drop(h),
    },
  };

  return WebAssembly.instantiate(wasmBytes, importObject).then(result => {
    pluginExports = result.instance.exports;
    nipA5Exports.push(pluginExports);
    return result;
  });
};

// host.goから呼ばれる: パラメータバッファをプラグインメモリ上に構築してptrを返す
self.build_nip_a5_params = function(pluginIndex, paramsJSON) {
  const exports = nipA5Exports[pluginIndex];
  if (!exports) return 0;
  let params;
  try { params = typeof paramsJSON === 'string' ? JSON.parse(paramsJSON) : paramsJSON; }
  catch { return 0; }
  return buildParamsBuffer(exports, params);
};

// ─── host.wasm (TinyGo) の起動 ────────────────────────────────────────────────
fetch('host.wasm')
  .then(r => r.arrayBuffer())
  .then(bytes => WebAssembly.instantiate(bytes, go.importObject))
  .then(result => go.run(result.instance))
  .catch(err => self.postMessage({ type: 'init_host_error', error: err.toString() }));
