import './style.css'

// ─── State ───────────────────────────────────────────────────────────────────
let worker = null
let hostReady = false
let mockMode = false
let loadedPlugins = []

const presets = {
  text: {
    id: 'abc123def456',
    pubkey: 'npub1testpubkey',
    kind: 1,
    content: 'Hello Nostr! This is a test event.',
    tags: [],
  },
  meta: {
    id: 'meta000111',
    pubkey: 'npub1testpubkey',
    kind: 0,
    content: JSON.stringify({ name: 'testuser', about: 'A test account' }),
    tags: [],
  },
  reaction: {
    id: 'react999',
    pubkey: 'npub1testpubkey',
    kind: 7,
    content: '+',
    tags: [['e', 'abc123def456'], ['p', 'npub1other']],
  },
}

// ─── DOM refs ────────────────────────────────────────────────────────────────
const statusDot  = document.getElementById('statusDot')
const statusText = document.getElementById('statusText')
const sendBtn    = document.getElementById('sendBtn')
const logEl      = document.getElementById('log')
const pluginList = document.getElementById('pluginList')

// ─── Logging ─────────────────────────────────────────────────────────────────
function addLog(type, tag, msg, json = null) {
  const now = new Date()
  const time = now.toTimeString().slice(0, 8) + '.' + String(now.getMilliseconds()).padStart(3, '0')
  const entry = document.createElement('div')
  entry.className = `log-entry ${type}`
  entry.innerHTML = `
    <span class="log-time">${time}</span>
    <span class="log-tag">${tag}</span>
    <span class="log-msg">${escHtml(msg)}${json ? `<div class="json-block">${escHtml(JSON.stringify(json, null, 2))}</div>` : ''}</span>
  `
  logEl.appendChild(entry)
  logEl.scrollTop = logEl.scrollHeight
}

function escHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// ─── Status ──────────────────────────────────────────────────────────────────
function setStatus(state, text) {
  statusDot.className = 'status-dot ' + state
  statusText.textContent = text
}

// ─── Worker ──────────────────────────────────────────────────────────────────
function initWorker() {
  if (worker) worker.terminate()
  // worker.js は public/ に置いてあるのでルートパスで参照
  worker = new Worker('/worker.js')
  hostReady = false

  worker.onmessage = (e) => {
    const msg = e.data
    switch (msg.type) {
      case 'ready':
        hostReady = true
        setStatus('ready', 'Host ready')
        addLog('ok', 'HOST', 'host.wasm ready')
        break
      case 'load_plugin_ok':
        setStatus('ready', `Plugin[${msg.index}] loaded`)
        sendBtn.disabled = false
        addLog('ok', 'HOST', `Plugin[${msg.index}] loaded successfully`)
        break
      case 'load_plugin_error':
        addLog('err', 'HOST', 'Plugin load error: ' + msg.error)
        break
      case 'on_event_ok': {
        let parsed
        try { parsed = JSON.parse(msg.event) } catch (_) { parsed = msg.event }
        addLog('ok', 'RESULT', 'Pipeline result:', parsed)
        break
      }
      case 'on_event_error':
        addLog('err', 'HOST', 'on_event error: ' + msg.error)
        break
      case 'init_host_error':
        setStatus('error', 'host.wasm load failed')
        addLog('err', 'HOST', 'host.wasm load failed: ' + msg.error)
        break
      default:
        addLog('host', 'HOST', JSON.stringify(msg))
    }
  }

  worker.onerror = (e) => {
    setStatus('error', 'Worker error')
    addLog('err', 'WORKER', e.message)
  }
}

// ─── Mock mode ───────────────────────────────────────────────────────────────
function enableMockMode() {
  mockMode = true
  hostReady = true
  setStatus('ready', 'Mock Mode — active')
  sendBtn.disabled = false
  addLog('ok', 'MOCK', 'Mock mode enabled — プラグインロジックをJSでシミュレートします')
  addLog('info', 'MOCK', 'plugin.wasmをロードするとMock Pluginとして登録されます')
}

function mockCallPlugin(event) {
  const result = { ...event }
  if (result.kind === 1) result.content = '[plugin] ' + result.content
  return result
}

// ─── Plugin file input ───────────────────────────────────────────────────────
document.getElementById('pluginFile').addEventListener('change', async (e) => {
  for (const file of e.target.files) {
    const bytes = new Uint8Array(await file.arrayBuffer())
    loadedPlugins.push({ name: file.name, bytes })

    const item = document.createElement('div')
    item.className = 'plugin-item'
    item.textContent = `${file.name} (${bytes.length} bytes)`
    pluginList.appendChild(item)

    addLog('ok', 'PLUGIN', `Loaded: ${file.name} (${bytes.length} bytes)`)

    if (mockMode) {
      addLog('info', 'MOCK', `${file.name} registered as mock plugin`)
      sendBtn.disabled = false
    } else if (worker) {
      worker.postMessage({ type: 'load_plugin', wasm: bytes })
      addLog('info', 'HOST', `Sending ${file.name} to Worker...`)
    }
  }
})

document.getElementById('clearPluginsBtn').addEventListener('click', () => {
  loadedPlugins = []
  pluginList.innerHTML = ''
  addLog('info', 'SYS', 'Plugins cleared')
  if (!hostReady) sendBtn.disabled = true
})

document.getElementById('mockBtn').addEventListener('click', enableMockMode)

// ─── Event sending ────────────────────────────────────────────────────────────
sendBtn.addEventListener('click', () => {
  const raw = document.getElementById('eventInput').value.trim()
  let event
  try {
    event = JSON.parse(raw)
  } catch (err) {
    addLog('err', 'ERR', 'Invalid JSON: ' + err.message)
    return
  }

  addLog('info', 'SEND', 'Sending event to plugin pipeline...', event)

  if (mockMode) {
    const t0 = performance.now()
    if (loadedPlugins.length === 0) {
      addLog('warn', 'MOCK', 'No plugins loaded — event passes through unchanged')
      addLog('ok', 'RESULT', 'Event (unmodified):', event)
      return
    }
    let current = { ...event }
    loadedPlugins.forEach((p, i) => {
      const before = { ...current }
      current = mockCallPlugin(current)
      addLog('plugin', `P[${i}]`, `${p.name}: content "${before.content}" → "${current.content}"`)
    })
    addLog('ok', 'RESULT', `Pipeline complete in ${(performance.now() - t0).toFixed(3)}ms`, current)
  } else if (worker) {
    worker.postMessage({ type: 'on_event', event: raw })
  } else {
    addLog('err', 'ERR', 'No host loaded — use Mock Mode or load host.wasm')
  }
})

// ─── Presets ─────────────────────────────────────────────────────────────────
window.loadPreset = (name) => {
  document.getElementById('eventInput').value = JSON.stringify(presets[name], null, 2)
  addLog('info', 'PRESET', `Loaded preset: ${name}`)
}

window.clearLog = () => { logEl.innerHTML = '' }

// ─── Drag & drop ─────────────────────────────────────────────────────────────
const pluginDrop = document.getElementById('pluginDrop')
pluginDrop.addEventListener('dragover', (e) => { e.preventDefault(); pluginDrop.classList.add('dragover') })
pluginDrop.addEventListener('dragleave', () => pluginDrop.classList.remove('dragover'))
pluginDrop.addEventListener('drop', (e) => {
  e.preventDefault()
  pluginDrop.classList.remove('dragover')
  const input = pluginDrop.querySelector('input')
  input.files = e.dataTransfer.files
  input.dispatchEvent(new Event('change'))
})

// ─── Init ─────────────────────────────────────────────────────────────────────
setStatus('loading', 'Waiting for host.wasm...')
addLog('info', 'SYS', 'Test harness ready')
addLog('info', 'SYS', 'host.wasm: tinygo build -o public/host.wasm -target wasm ./host/')
addLog('info', 'SYS', 'plugin.wasm: tinygo build -o public/plugin.wasm -target wasi ./plugin/')
addLog('warn', 'SYS', 'Workerでのhost.wasm実行にはTinyGo付属のwasm_exec.jsが必要です')
addLog('info', 'SYS', '今すぐテストするにはMock Modeを使ってください →')
initWorker()
