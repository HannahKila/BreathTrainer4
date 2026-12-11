// Sensor bridge (Vite plugin)
//
// Reads the Arduino over USB on the computer running `npm run dev`, and
// re-broadcasts every reading to all browsers that open the app — the
// computer's own browser AND phones on the same network — as Server-Sent
// Events at  /sensor/stream  (same origin as the app, so no CORS / IP setup).
//
// macOS / Linux: no extra dependency (uses `stty` + `cat`).
// Windows: run `npm install serialport` once; it is picked up automatically.
// Override the port with SENSOR_PORT=/dev/cu.usbmodemXXXX npm run dev

import fs from 'node:fs'
import { spawn } from 'node:child_process'

const BAUD = 115200
const RETRY_MS = 2000
const ALLOWED_COMMANDS = ['CHARGE ON', 'CHARGE OFF']

function findPortUnix() {
  if (process.env.SENSOR_PORT) return process.env.SENSOR_PORT
  try {
    const name = fs
      .readdirSync('/dev')
      .find(n => /^(cu\.usbmodem|cu\.usbserial|ttyACM|ttyUSB)/.test(n))
    return name ? `/dev/${name}` : null
  } catch {
    return null
  }
}

export default function sensorBridge() {
  const clients = new Set()
  let state = { connected: false, port: null }
  let reader = null // { stop(), write(text) }
  let retryTimer = null
  let buffer = ''
  let lineCount = 0
  let rate = 0 // 最近一秒收到的读数个数(Hz)
  setInterval(() => {
    rate = lineCount
    lineCount = 0
  }, 1000).unref?.()

  const send = (res, chunk) => {
    try {
      res.write(chunk)
    } catch {
      clients.delete(res)
    }
  }
  const broadcast = chunk => clients.forEach(res => send(res, chunk))
  const statusEvent = () => `event: status\ndata: ${JSON.stringify(state)}\n\n`

  function setState(next) {
    state = next
    broadcast(statusEvent())
  }

  function onData(chunk) {
    buffer += chunk.toString()
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      const value = line.trim()
      if (value === '') continue
      if (!value.startsWith('BAT:')) lineCount++ // 采样率只算气压读数
      broadcast(`data: ${value}\n\n`)
    }
  }

  function onClosed(log) {
    reader = null
    buffer = ''
    if (state.connected) log(`[sensor] disconnected from ${state.port}`)
    setState({ connected: false, port: null })
    scheduleRetry(log)
  }

  function scheduleRetry(log) {
    clearTimeout(retryTimer)
    retryTimer = setTimeout(() => open(log), RETRY_MS)
  }

  async function openWindows(log) {
    let SerialPort
    try {
      ;({ SerialPort } = await import('serialport'))
    } catch {
      log('[sensor] On Windows, run `npm install serialport` to read the Arduino.')
      return
    }
    const ports = await SerialPort.list()
    const info =
      ports.find(p => p.path === process.env.SENSOR_PORT) ||
      ports.find(p => p.vendorId?.toLowerCase() === '2341' || /arduino/i.test(p.manufacturer ?? ''))
    if (!info) return scheduleRetry(log)
    const port = new SerialPort({ path: info.path, baudRate: BAUD })
    port.on('open', () => {
      log(`[sensor] reading ${info.path}`)
      setState({ connected: true, port: info.path })
    })
    port.on('data', onData)
    port.on('close', () => onClosed(log))
    port.on('error', () => port.isOpen ? port.close() : onClosed(log))
    reader = { stop: () => port.isOpen && port.close(), write: text => port.write(text) }
  }

  function openUnix(log) {
    const path = findPortUnix()
    if (!path) return scheduleRetry(log)
    // Keep the device open (read + write) on fd 3 and set the baud rate on it.
    // Our stdin (fd 4) is copied to the board — that's how the app sends commands;
    // the board's output is read from fd 3.
    const child = spawn(
      'sh',
      [
        '-c',
        'exec 3<>"$1" 4<&0 && stty ' + BAUD + ' raw -echo <&3 && { cat <&4 >&3 & } && exec cat <&3',
        'sh',
        path
      ],
      { stdio: ['pipe', 'pipe', 'pipe'] }
    )
    child.stdin.on('error', () => {})
    let errText = ''
    child.stdout.on('data', chunk => {
      if (!state.connected) {
        log(`[sensor] reading ${path}`)
        setState({ connected: true, port: path })
      }
      onData(chunk)
    })
    child.stderr.on('data', chunk => (errText += chunk))
    child.on('exit', () => {
      child.stdin.end() // also stops the background writer
      if (/busy/i.test(errText)) {
        log(`[sensor] ${path} is busy — close the Arduino Serial Monitor or any browser tab using "Connect USB".`)
      }
      onClosed(log)
    })
    reader = {
      stop: () => {
        child.stdin.end()
        child.kill()
      },
      write: text => child.stdin.write(text)
    }
  }

  function open(log) {
    if (reader) return
    if (process.platform === 'win32') openWindows(log).catch(() => scheduleRetry(log))
    else openUnix(log)
  }

  function handler(req, res, next) {
    // 设备页用:测 ping,并告诉网页采样率和端口
    if (req.url?.startsWith('/sensor/ping')) {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify({ ...state, rate: state.connected ? rate : 0 }))
      return
    }
    // 网页发给 Arduino 的指令(目前只有充电按钮)
    if (req.url?.startsWith('/sensor/command') && req.method === 'POST') {
      let body = ''
      req.on('data', chunk => (body += chunk))
      req.on('end', () => {
        let command = ''
        try {
          command = JSON.parse(body).command
        } catch {
          // ignore bad input
        }
        const ok = ALLOWED_COMMANDS.includes(command) && Boolean(reader?.write)
        if (ok) reader.write(command + '\n')
        res.writeHead(ok ? 200 : 400, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok }))
      })
      return
    }
    // 一台设备的按键转发给所有打开的页面
    if (req.url?.startsWith('/sensor/remote') && req.method === 'POST') {
      let body = ''
      req.on('data', chunk => {
        if (body.length < 200) body += chunk
      })
      req.on('end', () => {
        let ok = false
        try {
          const { down, from } = JSON.parse(body)
          if (typeof down === 'boolean' && /^[a-z0-9]{1,16}$/.test(from)) {
            broadcast(`event: remote\ndata: ${JSON.stringify({ down, from })}\n\n`)
            ok = true
          }
        } catch {
          // ignore bad input
        }
        res.writeHead(ok ? 200 : 400, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok }))
      })
      return
    }
    if (!req.url?.startsWith('/sensor/stream')) return next()
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive'
    })
    res.write('retry: 1500\n\n')
    res.write(statusEvent())
    clients.add(res)
    req.on('close', () => clients.delete(res))
  }

  function setup(server) {
    const log = msg => server.config.logger.info(msg, { timestamp: true })
    server.middlewares.use(handler)
    open(log)
    server.httpServer?.on('close', () => {
      clearTimeout(retryTimer)
      reader?.stop()
    })
  }

  return {
    name: 'sensor-bridge',
    configureServer: setup,
    configurePreviewServer: setup
  }
}
