import './style.css'

// ─── State ───────────────────────────────────────────────────────────────────
let worker = null
let loadedPlugins = []

// ─── DOM refs ────────────────────────────────────────────────────────────────
const statusDot  = document.getElementById('statusDot')
const statusText = document.getElementById('statusText')
const runBtn     = document.getElementById('runBtn')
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

function setStatus(state, text) {
  statusDot.className = 'status-dot ' + state
  statusText.textContent = text
}

// ─── Worker ──────────────────────────────────────────────────────────────────
function initWorker() {
  if (worker) worker.terminate()
  worker = new Worker('/worker.js')

  worker.onmessage = (e) => {
    const msg = e.data
    switch (msg.type) {
      case 'ready':
        setStatus('ready', 'Host ready')
        addLog('ok', 'HOST', 'host.wasm ready')
        break
      case 'load_plugin_ok':
        setStatus('ready', `Plugin[${msg.index}] loaded`)
        runBtn.disabled = false
        addLog('ok', 'HOST', `Plugin[${msg.index}] loaded — relay接続待機中`)
        break
      case 'load_plugin_error':
        setStatus('error', 'Plugin load failed')
        addLog('err', 'HOST', 'Plugin load error: ' + msg.error)
        break
      case 'run_plugin_ok':
        addLog('ok', 'HOST', `Plugin[${msg.index}] run() called — イベント待機中...`)
        break
      case 'run_plugin_error':
        addLog('err', 'HOST', 'run() error: ' + msg.error)
        break
      case 'nip_a5_display':
        addLog('ok', 'DISPLAY', 'event:', msg.event)
        break
      case 'nip_a5_log':
        addLog('info', 'PLUGIN', msg.message)
        break
      case 'init_host_error':
        setStatus('error', 'host.wasm load failed')
        addLog('err', 'HOST', 'host.wasm load failed: ' + msg.error)
        break
      default:
        addLog('info', 'HOST', JSON.stringify(msg))
    }
  }

  worker.onerror = (e) => {
    setStatus('error', 'Worker error')
    addLog('err', 'WORKER', e.message)
  }
}

// ─── Plugin loader ────────────────────────────────────────────────────────────
document.getElementById('pluginFile').addEventListener('change', async (e) => {
  for (const file of e.target.files) {
    const bytes = new Uint8Array(await file.arrayBuffer())
    loadedPlugins.push({ name: file.name, bytes })

    const item = document.createElement('div')
    item.className = 'plugin-item'
    item.textContent = `${file.name} (${bytes.length} bytes)`
    pluginList.appendChild(item)

    addLog('ok', 'PLUGIN', `Loaded: ${file.name} (${bytes.length} bytes)`)

    if (worker) {
      const relayUrl = document.getElementById('relayUrl').value.trim() || 'wss://relay.damus.io'
      worker.postMessage({ type: 'load_plugin', wasm: bytes, relay_url: relayUrl })
      addLog('info', 'HOST', `Sending ${file.name} to Worker (relay: ${relayUrl})...`)
    }
  }
})

document.getElementById('clearBtn').addEventListener('click', () => {
  loadedPlugins = []
  pluginList.innerHTML = ''
  runBtn.disabled = true
  addLog('info', 'SYS', 'Plugins cleared')
})

// ─── Run ──────────────────────────────────────────────────────────────────────
runBtn.addEventListener('click', () => {
  if (!worker) return
  const paramsRaw = document.getElementById('paramsInput').value.trim()
  let params = []
  if (paramsRaw) {
    try { params = JSON.parse(paramsRaw) } catch (err) {
      addLog('err', 'ERR', 'Invalid params JSON: ' + err.message)
      return
    }
  }
  worker.postMessage({ type: 'run_plugin', params: JSON.stringify(params) })
  addLog('info', 'HOST', 'run() called', params.length ? params : undefined)
})

// ─── Drag & drop ─────────────────────────────────────────────────────────────
const dropZone = document.getElementById('pluginDrop')
dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('dragover') })
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'))
dropZone.addEventListener('drop', (e) => {
  e.preventDefault()
  dropZone.classList.remove('dragover')
  const input = dropZone.querySelector('input')
  input.files = e.dataTransfer.files
  input.dispatchEvent(new Event('change'))
})

window.clearLog = () => { logEl.innerHTML = '' }

// ─── Init ─────────────────────────────────────────────────────────────────────
setStatus('loading', 'Waiting for host.wasm...')
addLog('info', 'SYS', 'NIP-A5 host ready')
addLog('info', 'SYS', 'make host && make plugin_nip_a5')
initWorker()
