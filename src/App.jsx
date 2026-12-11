import { useEffect, useMemo, useRef, useState } from 'react'
import './App.css'
import DevicePage from './DevicePage.jsx'
import GamePage from './GamePage.jsx'
import { BATTERY_STATES, sendChargeCommand } from './battery.js'
import { CLIENT_ID } from './remoteKey.js'
import HomePage from './HomePage.jsx'
import RankPage from './RankPage.jsx'
import WelcomePage from './WelcomePage.jsx'
import {
  addGameRun,
  addHistory,
  downsampleCurve,
  loadGameRuns,
  loadHistory,
  loadProfile,
  saveProfile,
  stabilityScore
} from './storage.js'

// 结果卡片的文字评价(点卡片可以看具体数值)
// 时长:这次练习持续了多少秒
function rateLength(seconds) {
  if (seconds >= 15) return 'Excellent'
  if (seconds >= 10) return 'Great'
  if (seconds >= 5) return 'Good'
  return 'Keep going'
}
// 稳定度:按波动换算的百分比(和 Rank 页一致)
function rateStability(fluctuateKpa) {
  const score = stabilityScore(fluctuateKpa)
  if (score >= 90) return 'Very stable'
  if (score >= 80) return 'Fairly stable'
  if (score >= 65) return 'A bit shaky'
  return 'Unsteady'
}

const CHART_RANGE = 8 // 如果传感器数值经常超过 8,请调大(例如 20)
// 气压 → 高度 (0~1)。前 70% 是线性的,之后平滑地逼近 1,
// 所以曲线永远不会超过 WAVE_HEIGHT(栅格的 4/5),也不会被硬性截平。
// 曲线整体太矮就调小 FULL_SCALE,太容易接近上限就调大。
const FULL_SCALE = 5.5
const KNEE = 0.7
const pressureToHeight = pressure => {
  const x = Math.max(0, pressure) / FULL_SCALE
  if (x <= KNEE) return x
  return KNEE + (1 - KNEE) * (1 - Math.exp(-(x - KNEE) / (1 - KNEE)))
}

// 2. 波浪感:对高度做高斯平滑,数值越大越平滑(单位:采样点)
const WAVE_SMOOTH_SIGMA = 6

// 不吹气时,最高值虚线回落到当前曲线高度的速度(毫秒,越大回落越慢)
const PEAK_DECAY_MS = 1500
// 练习结束:实时曲线淡出的时长,之后再显现整场练习的结果曲线
const FADE_OUT_MS = 700
const STABILITY_SKIP_MS = 2000 // 平稳度:开始吹气后的前 2 秒(上升阶段)不计入
const STABILITY_TAIL_MS = 400  // 平稳度:最后收气下落的一小段不计入

// 训练中的波点动画:行数和列数
const DOT_ROWS = 8
const DOT_COLS = 21

// 5. 自动归零:不吹气时缓慢跟踪传感器的静止读数,抵消零点漂移
const BASELINE_TRACK_BAND = 1.5 // 和静止值相差小于这个数时,视为没在吹气
const BASELINE_TRACK_RATE = 0.02
// 读数在 RESTING_WINDOW_MS 内的波动小于 RESTING_RANGE,说明气压稳定没在变化
// (没在吹气,只是传感器零点漂移了),此时直接把零点拉到当前读数。
const RESTING_WINDOW_MS = 1200
const RESTING_RANGE = 0.5
const RESTING_REZERO_RATE = 0.08
const CHART_WIDTH = 350
const BASELINE_Y = 207 // 零线 = 最底部的栅格线,下面不再有负数区域

// Breathing detection settings
const BLOW_START_THRESHOLD = 2.0

// 传感器读数 → kPa
const toKpa = value => (Math.abs(value) / CHART_RANGE) * 0.7
const BLOW_END_THRESHOLD = 1.2
const START_CONFIRM_SAMPLES = 4
const END_CONFIRM_SAMPLES = 8

// Waveform appearance
const GRID_HEIGHT = 200 // 栅格总高度 (y=7 到 y=207)
const WAVE_HEIGHT = GRID_HEIGHT * 0.8 // 最高只到栅格的 4/5
const WINDOW_MS = 5000

function App() {
  const [isConnected, setIsConnected] = useState(false)
  const [isTraining, setIsTraining] = useState(false)
  const [sessionComplete, setSessionComplete] = useState(false)
  // 结束练习后、结果曲线显现前的淡出阶段
  const [finishing, setFinishing] = useState(false)
  // 结果卡片:点一下在"评价"和"具体数值"之间切换
  const [showLengthValue, setShowLengthValue] = useState(false)
  const [showFluctuateValue, setShowFluctuateValue] = useState(false)
  const [status, setStatus] = useState('Disconnected')
  const [duration, setDuration] = useState(0)
  const [samples, setSamples] = useState([])
  const [error, setError] = useState('')
  const [activeTab, setActiveTab] = useState('Train')
  // 读数回调里要知道当前在哪个页面(只有曲线训练页会在吹气时自动开始练习)
  const activeTabRef = useRef('Train')
  activeTabRef.current = activeTab
  // 小游戏用的实时气息大小(0~1),每个读数更新一次,不触发重新渲染
  const gameBreathRef = useRef(0)
  // 其它设备转发来的按键 { down, at }
  const remoteKeyRef = useRef({ down: false, at: 0 })
  // 每次打开 App 先显示欢迎页,点 Start 进入 Train 页
  const [showWelcome, setShowWelcome] = useState(true)
  const [profile, setProfile] = useState(loadProfile)
  // 灵敏度(设备页可调,存在个人资料里):只放大/缩小曲线高度,不影响吹气判断和成绩
  const sensitivity = profile.sensitivity ?? 1
  const sensitivityRef = useRef(sensitivity)
  sensitivityRef.current = sensitivity
  const [history, setHistory] = useState(loadHistory)
  const [gameRuns, setGameRuns] = useState(loadGameRuns)
  // 已保存过的那次练习(用开始时间标识),避免重复保存
  const savedSessionRef = useRef(null)

  const portRef = useRef(null)
  const eventSourceRef = useRef(null)
  // 'connecting' | 'ready'(桥接在线) | 'unavailable'(没有桥接,比如静态部署)
  const [bridgeState, setBridgeState] = useState('connecting')
  // 电量:'unknown'(没收到 / 旧程序)、'ok'(灯常亮)、'charging'(常亮+短暂熄灭)、'low'(灯闪烁,需要充电)
  const [battery, setBattery] = useState('unknown')
  const serialSupported = typeof navigator !== 'undefined' && 'serial' in navigator
  const readerRef = useRef(null)
  const startedAtRef = useRef(null)
  const activeRef = useRef(false)
  const sessionTimerRef = useRef(null)

  // Track the current session and its inactivity timeout.
  const sessionCompleteRef = useRef(false)
  const hasBlownRef = useRef(false)
  const lastBlowAtRef = useRef(null)
  const firstBlowAtRef = useRef(null)
  // 最高值虚线的高度:只升不降,直到开始新一次练习才重置
  const peakHoldRef = useRef(0)
  // 传感器静止时的读数(零点),以及 x 轴计时的起点
  const baselineRef = useRef(null)
  const timeOriginRef = useRef(null)
  const peakDecayAtRef = useRef(null)
  const finishTimerRef = useRef(null)
  // 连续几次读到吹气就自动开始练习(过滤单个噪声尖峰)
  const autoStartCountRef = useRef(0)
  // 平滑后的气压大小,用来判断是否还在吹气(过滤单个噪声尖峰)
  const recentReadingsRef = useRef([])

  // 处理传感器发来的一个读数(USB 和 WiFi 共用)
  function handleReading(text) {
    const line = String(text).trim()
    // 电量状态行:Arduino 每秒发一次 "BAT:charging" 或 "BAT:low"
    if (line.startsWith('BAT:')) {
      const next = line.slice(4)
      if (BATTERY_STATES.includes(next)) setBattery(next)
      return
    }
    const reading = Number(line)
    if (line === '' || !Number.isFinite(reading)) return

    const now = Date.now()

    // 记录最近一段时间的读数,判断气压是否稳定不变
    const recent = recentReadingsRef.current
    recent.push({ time: now, value: reading })
    while (recent.length > 0 && recent[0].time < now - RESTING_WINDOW_MS) {
      recent.shift()
    }
    const recentValues = recent.map(r => r.value)
    const isResting =
      recent.length >= 5 &&
      recent[recent.length - 1].time - recent[0].time >= RESTING_WINDOW_MS * 0.8 &&
      Math.max(...recentValues) - Math.min(...recentValues) < RESTING_RANGE

    // 减去静止零点:
    // - 读数接近零点 → 缓慢跟踪(抵消小漂移)
    // - 读数稳定不动(没在吹,只是零点漂到别处) → 较快地重新归零
    if (baselineRef.current === null) baselineRef.current = reading
    const offset = reading - baselineRef.current
    if (isResting) {
      baselineRef.current += offset * RESTING_REZERO_RATE
    } else if (Math.abs(offset) < BASELINE_TRACK_BAND) {
      baselineRef.current += offset * BASELINE_TRACK_RATE
    }
    const parsed = reading - baselineRef.current

    // 小游戏的气息:去掉静止噪声,映射到 0~1,再做平滑
    const magnitude = Math.abs(parsed)
    const gameTarget = magnitude < BLOW_END_THRESHOLD
      ? 0
      : pressureToHeight((magnitude - BLOW_END_THRESHOLD) * sensitivityRef.current)
    gameBreathRef.current += (gameTarget - gameBreathRef.current) * 0.3

    setStatus('Connected · Receiving data')

    // 记录第一次和最后一次吹气的时间,结束时用来裁掉首尾的空白
    if (
      activeRef.current &&
      !isResting &&
      Math.abs(parsed) >= BLOW_START_THRESHOLD
    ) {
      if (!hasBlownRef.current) {
        firstBlowAtRef.current = now
        // 计时从第一次吹气开始(而不是一进入页面 / 点 Try again 就开始)
        if (timeOriginRef.current === null) timeOriginRef.current = now
      }
      hasBlownRef.current = true
      lastBlowAtRef.current = now
    }

    // 还没开始练习时,一吹气就自动开始(结果页上不会自动开始,
    // 以免把刚出来的结果冲掉,要用 Begin session 重新开始)
    if (!activeRef.current && !sessionCompleteRef.current && activeTabRef.current === 'Session') {
      const blowingNow = !isResting && Math.abs(parsed) >= BLOW_START_THRESHOLD
      autoStartCountRef.current = blowingNow ? autoStartCountRef.current + 1 : 0
      if (autoStartCountRef.current >= START_CONFIRM_SAMPLES) {
        startSession({ keepRecent: true })
      }
    }

    setSamples(previous => {
      // Keep the completed session frozen until the next session starts.
      if (sessionCompleteRef.current) return previous

      const next = [
        ...previous,
        { time: now, value: parsed }
      ]

      // Keep all samples during a session so the final result can show
      // the complete curve. Outside a session, only keep the live window.
      // 按时间保留(窗口 + 2 秒余量),这样平滑算法的"起步段"落在
      // 画面左边之外,曲线移到左边缘时不会自己往下掉。
      return activeRef.current
        ? next
        : next.filter(s => s.time >= now - WINDOW_MS - 2000)
    })
  }

  function resetConnectionState() {
    baselineRef.current = null
    recentReadingsRef.current = []
    timeOriginRef.current = null // 还没吹气:不显示计时
  }

  // 主要连接方式:运行 `npm run dev` 的电脑通过 USB 读 Arduino(sensor-bridge.js),
  // 再把读数推给所有打开这个网页的浏览器 —— 电脑自己的和同一网络里的手机。
  // 和网页同源(/sensor/stream),所以不用填 IP。
  function connectBridge() {
    eventSourceRef.current?.close()
    setError('')
    setStatus('Connecting...')
    setBridgeState('connecting')

    const source = new EventSource('/sensor/stream')
    eventSourceRef.current = source
    let opened = false

    source.onopen = () => {
      opened = true
      setBridgeState('ready')
    }
    // 桥接告诉我们 Arduino 有没有插着
    source.addEventListener('status', event => {
      const { connected } = JSON.parse(event.data)
      if (connected) resetConnectionState()
      setIsConnected(connected)
      if (!connected) setBattery('unknown')
      setStatus(connected ? 'Connected · Receiving data' : 'Waiting for Arduino on USB...')
    })
    source.addEventListener('remote', event => {
      const { down, from } = JSON.parse(event.data)
      if (from === CLIENT_ID) return
      remoteKeyRef.current = { down, at: performance.now() }
    })
    source.onmessage = event => {
      for (const line of event.data.split('\n')) handleReading(line)
    }
    source.onerror = () => {
      if (!opened) {
        // 没有桥接(比如网页是静态部署的):退回到浏览器直连 USB
        source.close()
        eventSourceRef.current = null
        setBridgeState('unavailable')
        setIsConnected(false)
        setBattery('unknown')
        setStatus('Disconnected')
      } else {
        setIsConnected(false)
        setBattery('unknown')
        setStatus('Reconnecting...')
      }
    }
  }

  // 打开网页就自动连上桥接
  useEffect(() => {
    connectBridge()
    return () => eventSourceRef.current?.close()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function connectSerial() {
    if (!('serial' in navigator)) {
      setError('USB connection is not supported in this browser. Use desktop Chrome or Edge.')
      return
    }

    try {
      setError('')
      setStatus('Choose your device...')

      const port = await navigator.serial.requestPort()
      await port.open({ baudRate: 115200 })

      portRef.current = port
      resetConnectionState()
      setIsConnected(true)
      setStatus('Connected · Waiting for data')

      const reader = port.readable.getReader()
      readerRef.current = reader

      const decoder = new TextDecoder()
      let buffer = ''

      try {
        while (true) {
          const { value, done } = await reader.read()
          if (done) break

          buffer += decoder.decode(value, { stream: true })

          const lines = buffer.split(/\r?\n/)
          buffer = lines.pop() ?? ''

          for (const line of lines) {
            handleReading(line)
          }
        }
      } finally {
        reader.releaseLock()
        readerRef.current = null
      }
    } catch (err) {
      if (
        err.name !== 'NotFoundError' &&
        err.name !== 'AbortError'
      ) {
        setError(err.message || 'Serial connection failed.')
      }
    } finally {
      const port = portRef.current
      portRef.current = null

      if (port?.readable) {
        try {
          await port.close()
        } catch {
          // Port may already be closed.
        }
      }

      setIsConnected(false)

      setBattery('unknown')
      setStatus('Disconnected')
    }
  }

  async function disconnectSerial() {
    try {
      await readerRef.current?.cancel()
    } catch {
      // Reader may already be stopped.
    }
  }

  useEffect(() => {
    if (!isTraining) return undefined

    sessionTimerRef.current = window.setInterval(() => {
      if (firstBlowAtRef.current) {
        setDuration(
          (Date.now() - firstBlowAtRef.current) / 1000
        )
      }
    }, 100)

    return () => window.clearInterval(sessionTimerRef.current)
  }, [isTraining])

  // 统一的结束逻辑:Finish 按钮和 End session 都走这里。
  // 先冻结并淡出实时曲线,FADE_OUT_MS 之后再显现整场练习的结果曲线。
  function finishSession() {
    if (!activeRef.current) return

    activeRef.current = false
    sessionCompleteRef.current = true // 冻结数据,淡出期间曲线不再移动

    setIsTraining(false)
    setFinishing(true)
    setStatus('Session complete')

    const first = firstBlowAtRef.current
    const last = lastBlowAtRef.current
    const startedAt = startedAtRef.current ?? Date.now()
    const endedAt = Date.now()

    window.clearTimeout(finishTimerRef.current)
    finishTimerRef.current = window.setTimeout(() => {
      if (first !== null && last !== null) {
        // 裁掉开头的空等和结尾的 3 秒平线,只保留真正的练习部分。
        const from = Math.max(first - 600, startedAt)
        const to = last + 800

        setSamples(previous => {
          const trimmed = previous.filter(
            s => s.time >= from && s.time <= to
          )
          return trimmed.length > 1 ? trimmed : previous
        })
        setDuration((to - from) / 1000)
      } else {
        setDuration((endedAt - startedAt) / 1000)
      }

      setFinishing(false)
      setSessionComplete(true)
    }, FADE_OUT_MS)
  }

  // 开始一次新练习。keepRecent:保留最近 1 秒的数据,
  // 这样吹气自动开始时,这一口气的开头也会画进曲线里。
  function startSession({ keepRecent = false } = {}) {
    const now = Date.now()
    window.clearTimeout(finishTimerRef.current)
    setFinishing(false)
    activeRef.current = true
    sessionCompleteRef.current = false
    hasBlownRef.current = keepRecent
    lastBlowAtRef.current = keepRecent ? now : null
    firstBlowAtRef.current = keepRecent ? now : null
    startedAtRef.current = keepRecent ? now - 1000 : now
    // 吹气自动开始时,0s 就是这口气开始的那一刻;Try again 则等到下一次吹气才开始计时
    timeOriginRef.current = keepRecent ? now : null
    peakHoldRef.current = 0
    autoStartCountRef.current = 0

    setSessionComplete(false)
    setShowLengthValue(false)
    setShowFluctuateValue(false)
    setIsTraining(true)
    setDuration(0)
    setSamples(previous =>
      keepRecent ? previous.filter(s => s.time >= now - 1000) : []
    )
    setStatus('Ready to breathe')
  }

  function toggleTraining() {
    if (activeRef.current) {
      finishSession()
      return
    }
    startSession()
  }

  useEffect(() => {
    return () => {
      activeRef.current = false
      readerRef.current?.cancel().catch(() => {})
      eventSourceRef.current?.close()
      window.clearInterval(sessionTimerRef.current)
      window.clearTimeout(finishTimerRef.current)
    }
  }, [])

  // 1. Smooth breathing waveform with noise filtering and gentle transitions.
  const smoothSamples = useMemo(() => {
    if (samples.length === 0) return []

    const NOISE_THRESHOLD = 1.8
    const DEAD_BAND = 0.45
    const VARIATION_SCALE = 0.6 // 越大,强弱吹气的高度差越明显
    const WINDOW_SIZE = 9

    let filteredValue = 0
    let wasBlowing = false

    return samples.map((sample, index) => {
      const raw = sample.value

      // 2. Smooth the local input with a moving average.
      const start = Math.max(0, index - WINDOW_SIZE + 1)
      const windowSamples = samples.slice(start, index + 1)

      const average =
        windowSamples.reduce((sum, item) => sum + item.value, 0) /
        windowSamples.length

      const avgMagnitude = Math.abs(average)

      let smoothedTarget = 0

      if (avgMagnitude > NOISE_THRESHOLD) {
        const excess = Math.max(0, avgMagnitude - NOISE_THRESHOLD)

        smoothedTarget =
          Math.sign(average) *
          (NOISE_THRESHOLD + DEAD_BAND + excess * VARIATION_SCALE)
      }

      // 3. Ease into and out of blowing instead of snapping.
      const isBlowingNow = Math.abs(smoothedTarget) > 0

      const alpha = isBlowingNow
        ? (wasBlowing ? 0.24 : 0.12)
        : (wasBlowing ? 0.10 : 0.06)

      filteredValue += (smoothedTarget - filteredValue) * alpha

      // 4. Keep the resting line perfectly flat.
      if (
        Math.abs(raw) < NOISE_THRESHOLD * 0.65 &&
        Math.abs(filteredValue) < NOISE_THRESHOLD
      ) {
        filteredValue = 0
      }

      wasBlowing = isBlowingNow

      return {
        ...sample,
        value: filteredValue,
      }
    })
  }, [samples])

  // 2. Detect a real blowing event, build the waveform points,
  // and track the highest drawn height (peakDelta) for the guide line.
  const fullSessionView = sessionComplete

  const fmtSeconds = n =>
    `${Math.floor(Math.max(0, n))}s`

  const latestTime = smoothSamples.length > 0
    ? smoothSamples[smoothSamples.length - 1].time
    : Date.now()

  // Live mode scrolls through a five-second window. Once finished,
  // spread the complete session across the chart for review.
  const timeToX = time =>
    CHART_WIDTH - ((latestTime - time) / WINDOW_MS) * CHART_WIDTH

  const { points: coords, peakDelta, currentDelta, blowingNow } = (() => {
    let isBlowing = false
    let aboveCount = 0
    let belowCount = 0
    let envelope = 0

    // 先算出每个采样点的原始高度
    const rawDeltas = smoothSamples.map(sample => {
      const pressure = Math.abs(sample.value)

      if (!isBlowing) {
        if (pressure >= BLOW_START_THRESHOLD) aboveCount++
        else aboveCount = 0

        if (aboveCount >= START_CONFIRM_SAMPLES) {
          isBlowing = true
          belowCount = 0
        }
      } else {
        if (pressure <= BLOW_END_THRESHOLD) belowCount++
        else belowCount = 0

        if (belowCount >= END_CONFIRM_SAMPLES) {
          isBlowing = false
          aboveCount = 0
        }
      }

      // Ease into and out of the wave so it never snaps on abruptly.
      const target = isBlowing ? 1 : 0
      envelope += (target - envelope) * (target ? 0.12 : 0.10)

      return envelope < 0.008
        ? 0
        : pressureToHeight(pressure * sensitivity) * WAVE_HEIGHT * envelope
    })

    // 高斯平滑,让曲线像柔和的波浪
    const radius = Math.ceil(WAVE_SMOOTH_SIGMA * 2.5)
    const kernel = Array.from({ length: radius * 2 + 1 }, (_, i) =>
      Math.exp(-((i - radius) ** 2) / (2 * WAVE_SMOOTH_SIGMA ** 2))
    )
    const deltas = rawDeltas.map((_, index) => {
      let sum = 0
      let weight = 0
      for (let k = -radius; k <= radius; k++) {
        const j = index + k
        if (j < 0 || j >= rawDeltas.length) continue
        const w = kernel[k + radius]
        sum += rawDeltas[j] * w
        weight += w
      }
      return weight > 0 ? sum / weight : 0
    })

    let maxDelta = 0
    const points = smoothSamples.map((sample, index) => {
      const x = fullSessionView
        ? (smoothSamples.length <= 1
            ? CHART_WIDTH
            : (index / (smoothSamples.length - 1)) * CHART_WIDTH)
        : timeToX(sample.time)

      const delta = deltas[index]
      if (delta > maxDelta) maxDelta = delta

      return { x, y: BASELINE_Y - delta }
    })

    const tail = {
      peakDelta: maxDelta,
      currentDelta: deltas.length > 0 ? deltas[deltas.length - 1] : 0,
      blowingNow: isBlowing
    }

    if (fullSessionView) return { points, ...tail }

    // 1. 曲线一直延伸到最左边,不再在左侧淡出到 0:
    // 保留窗口内的点,再多留一个窗口外的点,让线条从边缘外接进来。
    const firstVisible = points.findIndex(point => point.x >= 0)
    return {
      points: firstVisible === -1
        ? []
        : points.slice(Math.max(0, firstVisible - 1)),
      ...tail
    }
  })()

  // 4. 实时模式下,竖向栅格和 x 轴刻度跟着曲线一起向左滚动
  // timeOrigin:第一次吹气的时间;还没吹气时为 null,x 轴不显示秒数
  const timeOrigin = timeOriginRef.current
  const gridOrigin = timeOrigin ?? 0
  const movingGridX = []
  const timeTicks = []
  if (!fullSessionView) {
    const windowStart = latestTime - WINDOW_MS
    const GRID_STEP_MS = 250
    for (
      let t = Math.ceil((windowStart - gridOrigin) / GRID_STEP_MS) * GRID_STEP_MS;
      t <= latestTime - gridOrigin;
      t += GRID_STEP_MS
    ) {
      movingGridX.push(timeToX(gridOrigin + t))
    }
    for (
      let sec = timeOrigin === null ? 0 : Math.ceil((windowStart - timeOrigin) / 1000);
      timeOrigin !== null && sec <= Math.floor((latestTime - timeOrigin) / 1000);
      sec++
    ) {
      if (sec < 0) continue
      timeTicks.push({ key: sec, x: timeToX(timeOrigin + sec * 1000), label: `${sec}s` })
    }
  }
  const xLabels = fullSessionView
    ? [
        'Start',
        fmtSeconds(duration * 0.25),
        fmtSeconds(duration * 0.5),
        fmtSeconds(duration * 0.75),
        'End'
      ].map((label, i) => ({ key: i, x: (i / 4) * CHART_WIDTH, label }))
    : timeTicks

  // 最高值虚线:曲线超过它时同步上升;吹气中保持在最高位置;
  // 不吹气时慢慢回落到当前曲线高度。结果页显示整场练习的最高值。
  if (!fullSessionView && !finishing) {
    let hold = peakHoldRef.current
    const lastAt = peakDecayAtRef.current ?? latestTime
    if (currentDelta >= hold) {
      hold = currentDelta
    } else if (!blowingNow) {
      const dt = Math.max(0, latestTime - lastAt)
      hold = currentDelta + (hold - currentDelta) * Math.exp(-dt / PEAK_DECAY_MS)
    }
    peakHoldRef.current = hold
    peakDecayAtRef.current = latestTime
  }
  const peakLineDelta = fullSessionView ? peakDelta : peakHoldRef.current

  // 3. Smooth quadratic curves avoid the overshoot that can
  // occur with aggressive cubic Bezier control points.
  function makeSmoothPath(points) {
    if (points.length === 0) return ''

    if (points.length === 1) {
      return `M ${points[0].x} ${points[0].y}`
    }

    let path = `M ${points[0].x} ${points[0].y}`

    for (let i = 1; i < points.length - 1; i++) {
      const current = points[i]
      const next = points[i + 1]

      const midX = (current.x + next.x) / 2
      const midY = (current.y + next.y) / 2

      path +=
        ` Q ${current.x} ${current.y}` +
        ` ${midX} ${midY}`
    }

    const last = points[points.length - 1]

    path += ` Q ${last.x} ${last.y} ${last.x} ${last.y}`

    return path
  }

  const chartPath = makeSmoothPath(coords)

  // 上一次尝试的曲线(半透明虚线),给这一次做参考。
  // 时间对齐:两次都从"第一次吹气前 0.6 秒"算起,和结果裁剪的起点一致,
  // 所以同一时刻两条线可以直接比较高低。
  const reference = history.find(item => item.id !== startedAtRef.current) ?? null
  const ghostPath = (() => {
    if (!reference || !reference.curve || reference.curve.length < 2) return ''
    const curve = reference.curve
    const refLengthMs = reference.length * 1000
    // 在上一次曲线里按时间取高度(线性插值)
    const heightAt = t => {
      const pos = (t / refLengthMs) * (curve.length - 1)
      const i = Math.floor(pos)
      const frac = pos - i
      return curve[i] + ((curve[i + 1] ?? curve[i]) - curve[i]) * frac
    }
    const points = []

    if (fullSessionView) {
      // 结果页:按同样的时间比例铺在整个图上
      const durationMs = Math.max(duration * 1000, 1)
      const steps = 160
      for (let k = 0; k <= steps; k++) {
        const t = (k / steps) * Math.min(refLengthMs, durationMs)
        points.push({
          x: (t / durationMs) * CHART_WIDTH,
          y: BASELINE_Y - heightAt(t) * WAVE_HEIGHT
        })
      }
    } else {
      // 实时:等这一次开始吹气后,上一次的曲线和它同步滚动
      if (!isTraining || firstBlowAtRef.current === null) return ''
      const origin = Math.max(firstBlowAtRef.current - 600, startedAtRef.current ?? 0)
      const steps = 120
      for (let k = 0; k <= steps; k++) {
        const time = latestTime - WINDOW_MS - 200 + (k / steps) * (WINDOW_MS + 200)
        const t = time - origin
        if (t < 0 || t > refLengthMs) continue
        points.push({ x: timeToX(time), y: BASELINE_Y - heightAt(t) * WAVE_HEIGHT })
      }
    }
    return makeSmoothPath(points)
  })()

  // 4. Liquid contours spread through the space between
  // the baseline and the real pressure waveform.
  // Every layer has a different ripple profile.
  const rippleLevels = [
    0.12, 0.22, 0.32, 0.42,
    0.52, 0.62, 0.72, 0.82, 0.92
  ]

  const ripplePaths = rippleLevels.map((level, layerIndex) => {
    const layerPoints = coords.map(point => {
      const distance = point.y - BASELINE_Y
      const phase = layerIndex * 0.72

      const oscillation =
        Math.sin(point.x * 0.045 + phase) * 1.5 +
        Math.sin(point.x * 0.083 - phase) * 0.6

      const rippleAmount = Math.sin(level * Math.PI)

      return {
        x: point.x,
        y:
          BASELINE_Y +
          distance * level +
          oscillation * rippleAmount
      }
    })

    return {
      path: makeSmoothPath(layerPoints),
      level,
      index: layerIndex
    }
  })

  // Fill the area between the actual waveform and baseline.
  const areaPath = coords.length > 1
    ? `${chartPath} L ${coords[coords.length - 1].x} ${BASELINE_Y} L ${coords[0].x} ${BASELINE_Y} Z`
    : ''

  const referencePath =
    `M 0 ${BASELINE_Y} L ${CHART_WIDTH} ${BASELINE_Y}`

  // 训练中:波点动画随当前气息强弱放大(0~1)
  const breathLevel = Math.min(1, currentDelta / WAVE_HEIGHT)

  // 结束后的结果:练习时长 + 平稳度
  // 平稳度只看“吹起来以后、稳在高处”的那段:
  // 开始吹气后的前 STABILITY_SKIP_MS(上升阶段)和最后 STABILITY_TAIL_MS(收气下落)都不算,
  // 剩下部分的气压标准差(kPa)越小越平稳。
  const resultStats = (() => {
    if (!sessionComplete) return null
    const threshold = toKpa(BLOW_START_THRESHOLD)
    const blowing = smoothSamples
      .map(sample => ({ time: sample.time, kpa: toKpa(sample.value) }))
      .filter(sample => sample.kpa >= threshold)

    let steady = []
    if (blowing.length > 0) {
      const start = blowing[0].time + STABILITY_SKIP_MS
      const end = blowing[blowing.length - 1].time - STABILITY_TAIL_MS
      steady = blowing.filter(sample => sample.time >= start && sample.time <= end)
      // 吹得太短(不到约 2.5 秒)时,退而用后半段来算
      if (steady.length < 10) steady = blowing.slice(Math.floor(blowing.length / 2))
    }

    const values = steady.map(sample => sample.kpa)
    const n = values.length || 1
    const mean = values.reduce((sum, v) => sum + v, 0) / n
    const variance = values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / n
    const fluctuateKpa = Math.sqrt(variance)
    return {
      lengthSec: duration,
      fluctuateKpa,
      hasBlown: blowing.length > 0,
      length: `${duration.toFixed(1)}s`,
      fluctuate: `±${fluctuateKpa.toFixed(2)}`
    }
  })()

  // 练习结束、结果出来后,把这次练习存进历史记录(Home 和 Rank 页用)
  useEffect(() => {
    if (!sessionComplete || !resultStats?.hasBlown) return
    const id = startedAtRef.current
    if (id === null || savedSessionRef.current === id) return
    savedSessionRef.current = id

    const heights = coords.map(point => (BASELINE_Y - point.y) / WAVE_HEIGHT)
    setHistory(addHistory({
      id,
      date: Date.now(),
      length: Math.round(resultStats.lengthSec * 10) / 10,
      fluctuate: Math.round(resultStats.fluctuateKpa * 1000) / 1000,
      curve: downsampleCurve(heights, 160)
    }))
    // 只在结果出现的那一刻保存;结果数据和 sessionComplete 在同一次渲染里更新
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionComplete])

  // 设备页的充电按钮:通知 Arduino,并立即在界面上显示(Arduino 一秒内会确认)
  async function toggleCharging() {
    const on = battery !== 'charging'
    const previous = battery
    setBattery(on ? 'charging' : 'full')
    try {
      if (!(await sendChargeCommand(on))) setBattery(previous)
    } catch {
      setBattery(previous)
    }
  }

  function updateProfile(next) {
    setProfile(next)
    saveProfile(next)
  }


  // 下方区域:还没有结果时一直显示波点动画;结束后才显示结果卡片
  const showBreathPanel = !sessionComplete

  return (
    <main className="app">
      {/* 背景:缓慢漂浮的模糊"果冻",像流动的水 */}
      <div className={`jelly-bg page-${activeTab.toLowerCase()}`} aria-hidden="true">
        <span className="jelly jelly-1" />
        <span className="jelly jelly-2" />
        <span className="jelly jelly-3" />
        <span className="jelly jelly-4" />
      </div>

      <div className="status-bar" aria-hidden="true">
        <span>9:41</span>
        <span className="status-icons">
          <i />
          <svg className="status-wifi" viewBox="0 0 16 12" aria-hidden="true">
            <path d="M8 11.6 5.6 9.2a3.4 3.4 0 0 1 4.8 0z" />
            <path d="M3.9 7.4a5.8 5.8 0 0 1 8.2 0l1.1-1.1a7.4 7.4 0 0 0-10.4 0z" />
            <path d="M1.1 4.6a9.8 9.8 0 0 1 13.8 0L16 3.5a11.4 11.4 0 0 0-16 0z" />
          </svg>
          <b />
        </span>
      </div>

      {activeTab === 'Home' && (
        <HomePage
          profile={profile}
          onProfileChange={updateProfile}
          history={history}
          onStart={() => setActiveTab('Session')}
        />
      )}

      {activeTab === 'Rank' && (
        <RankPage
          runs={gameRuns}
          profile={profile}
          onBack={() => setActiveTab('Train')}
        />
      )}

      {activeTab === 'Train' && (
        <GamePage
          breathRef={gameBreathRef}
          remoteKeyRef={remoteKeyRef}
          connected={isConnected}
          onFinish={distance => setGameRuns(addGameRun({ id: Date.now(), date: Date.now(), distance }))}
          onShowRank={() => setActiveTab('Rank')}
        />
      )}

      {activeTab === 'Device' && (
        <DevicePage
          connected={isConnected}
          battery={battery}
          onToggleCharging={toggleCharging}
          sensitivity={sensitivity}
          onSensitivityChange={value => updateProfile({ ...profile, sensitivity: value })}
        />
      )}

      {activeTab === 'Session' && (<>
      <header className="page-heading has-back">
        <div>
          <h1>Breathe Trainer</h1>
          <p>Stability</p>
        </div>
        <button type="button" className="icon-button" onClick={() => setActiveTab('Home')} aria-label="Back to home">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M20 12H5M11 6l-6 6 6 6" />
          </svg>
        </button>
      </header>

      <section
        className="chart-section"
        aria-label="Live breath stability chart"
      >
        <div className="chart-wrap">
          <svg
            className="chart-svg"
            viewBox="0 0 350 230"
            preserveAspectRatio="none"
            role="img"
            aria-label="Live breath waveform"
          >
            <defs>
              <linearGradient
                id="liquidFill"
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop
                  offset="0%"
                  stopColor="#d9674a"
                  stopOpacity="0.38"
                />
                <stop
                  offset="48%"
                  stopColor="#e8936f"
                  stopOpacity="0.18"
                />
                <stop
                  offset="100%"
                  stopColor="#f3c9b5"
                  stopOpacity="0.02"
                />
              </linearGradient>

              <linearGradient
                id="rippleStroke"
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop
                  offset="0%"
                  stopColor="#d9674a"
                  stopOpacity="0.85"
                />
                <stop
                  offset="100%"
                  stopColor="#f0b49c"
                  stopOpacity="0.15"
                />
              </linearGradient>

              <linearGradient
                id="mainWaveStroke"
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop offset="0%" stopColor="#c9553a" />
                <stop offset="100%" stopColor="#e8876a" />
              </linearGradient>

              {/* 实时曲线在最左边只做透明度淡出,高度不变 */}
              <linearGradient
                id="edgeFadeGradient"
                gradientUnits="userSpaceOnUse"
                x1="0"
                y1="0"
                x2="56"
                y2="0"
              >
                <stop offset="0%" stopColor="#000" />
                <stop offset="100%" stopColor="#fff" />
              </linearGradient>
              <mask
                id="edgeFadeMask"
                maskUnits="userSpaceOnUse"
                x="-20"
                y="-60"
                width="400"
                height="320"
              >
                <rect
                  x="-20"
                  y="-60"
                  width="400"
                  height="320"
                  fill="url(#edgeFadeGradient)"
                />
              </mask>

              <filter
                id="waveGlow"
                x="-30%"
                y="-100%"
                width="160%"
                height="300%"
              >
                <feGaussianBlur stdDeviation="3" />
              </filter>
            </defs>

            {(fullSessionView
              ? Array.from({ length: 17 }, (_, i) => 10 + i * 20)
              : movingGridX
            ).map((x, i) => (
              <line
                key={`v${i}`}
                x1={x}
                y1="7"
                x2={x}
                y2={BASELINE_Y}
                className="grid-line"
              />
            ))}

            {Array.from({ length: 11 }, (_, i) => (
              <line
                key={`h${i}`}
                x1="0"
                y1={7 + i * 20}
                x2="350"
                y2={7 + i * 20}
                className="grid-line"
              />
            ))}

            <path
              d={referencePath}
              className="reference-line"
            />

            {/* 半透明虚线:始终停在本次练习的最高波峰,只升不降 */}
            {peakLineDelta > 1 && (
              <g
                style={{
                  transform: `translateY(${-peakLineDelta}px)`
                }}
              >
                <line
                  x1="0"
                  x2={CHART_WIDTH}
                  y1={BASELINE_Y}
                  y2={BASELINE_Y}
                  stroke="#c9553a"
                  strokeWidth="1.4"
                  strokeDasharray="3.5 5"
                  strokeOpacity="0.6"
                />
              </g>
            )}

            {ghostPath && (
              <g
                key={sessionComplete ? 'ghost-result' : 'ghost-live'}
                mask={sessionComplete ? undefined : 'url(#edgeFadeMask)'}
                className={sessionComplete ? 'result-reveal' : finishing ? 'live-fade-out' : ''}
              >
                <path
                  d={ghostPath}
                  className="ghost-line"
                />
              </g>
            )}

            {coords.length > 1 && (
              <g
                key={sessionComplete ? 'result' : 'live'}
                mask={sessionComplete ? undefined : 'url(#edgeFadeMask)'}
              >
              <g
                className={
                  sessionComplete
                    ? 'result-reveal'
                    : finishing
                      ? 'live-fade-out'
                      : ''
                }
              >
                <path
                  d={areaPath}
                  fill="url(#liquidFill)"
                  stroke="none"
                />

                {ripplePaths.map(ripple => (
                  <path
                    key={`ripple-${ripple.index}`}
                    d={ripple.path}
                    fill="none"
                    stroke="url(#rippleStroke)"
                    strokeWidth={0.65 + ripple.level * 0.7}
                    strokeOpacity={
                      0.16 + ripple.level * 0.62
                    }
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ))}

                <path
                  d={chartPath}
                  fill="none"
                  stroke="#e8876a"
                  strokeWidth="8"
                  strokeOpacity="0.25"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  filter="url(#waveGlow)"
                />

                <path
                  d={chartPath}
                  fill="none"
                  stroke="url(#mainWaveStroke)"
                  strokeWidth="2.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />

                <path
                  d={chartPath}
                  fill="none"
                  stroke="#fff3ec"
                  strokeWidth="0.8"
                  strokeOpacity="0.6"
                  strokeLinecap="round"
                  transform="translate(0 -0.8)"
                />
              </g>
              </g>
            )}
          </svg>

          <div
            key={sessionComplete ? 'result-labels' : 'live-labels'}
            className={`x-labels${finishing ? ' live-fade-out' : ''}${sessionComplete ? ' labels-reveal' : ''}`}
          >
            {xLabels.map(tick => (
              <span
                key={tick.key}
                style={{
                  left: `${(tick.x / CHART_WIDTH) * 100}%`,
                  // 刻度从左右边缘进出时淡入淡出
                  opacity: Math.max(0, Math.min(1, tick.x / 20, (CHART_WIDTH - tick.x) / 20 + 0.6))
                }}
              >
                {tick.label}
              </span>
            ))}
          </div>
        </div>
      </section>

      <button
        className="ranking-button"
        onClick={() => (sessionComplete ? startSession() : finishSession())}
        disabled={!isTraining && !sessionComplete}
      >
        {sessionComplete ? 'Try again' : 'Finish'}
      </button>

      {showBreathPanel ? (
        <section
          className={`breath-panel${finishing ? ' panel-fade-out' : ''}`}
          aria-label="Breathe out"
          style={{ '--breath': breathLevel }}
        >
          <div className="dot-field" aria-hidden="true">
            {Array.from({ length: DOT_ROWS * DOT_COLS }, (_, i) => {
              const row = Math.floor(i / DOT_COLS)
              const col = i % DOT_COLS
              // 到中心的距离,决定波纹从中间向外扩散的先后
              const d = Math.hypot(
                (col - (DOT_COLS - 1) / 2) / ((DOT_COLS - 1) / 2),
                (row - (DOT_ROWS - 1) / 2) / ((DOT_ROWS - 1) / 2)
              )
              return (
                <span key={i} className="dot-cell" style={{ '--d': d }}>
                  <i className="dot" />
                  <i className="dot-lit" />
                </span>
              )
            })}
          </div>
          <p className="breathe-text">breathe out</p>
        </section>
      ) : (
        <section
          className="result-grid result-cards-reveal"
          aria-label="Session result"
        >
          <button
            type="button"
            className="metric-card"
            onClick={() => setShowLengthValue(v => !v)}
            aria-pressed={showLengthValue}
          >
            <span>length</span>
            <strong key={showLengthValue ? 'value' : 'rating'}>
              {showLengthValue ? resultStats.length : rateLength(resultStats.lengthSec)}
            </strong>
            <em>{showLengthValue ? 'tap for rating' : 'tap for details'}</em>
          </button>

          <button
            type="button"
            className="metric-card"
            onClick={() => setShowFluctuateValue(v => !v)}
            aria-pressed={showFluctuateValue}
          >
            <span>stability</span>
            <strong key={showFluctuateValue ? 'value' : 'rating'}>
              {showFluctuateValue ? (
                <>
                  {resultStats.fluctuate}
                  <small> kPa · {stabilityScore(resultStats.fluctuateKpa)}%</small>
                </>
              ) : (
                rateStability(resultStats.fluctuateKpa)
              )}
            </strong>
            <em>{showFluctuateValue ? 'tap for rating' : 'tap for details'}</em>
          </button>
        </section>
      )}

      {/* 连接是自动的(电脑上的 sensor-bridge),界面上不显示连接控件。
          只有在没有桥接时(比如静态部署),才显示浏览器直连 USB 的备用按钮。 */}
      {(bridgeState === 'unavailable' || error) && (
        <div className="connection-controls">
          {bridgeState === 'unavailable' && !isConnected && serialSupported && (
            <button onClick={connectSerial} className="connect-button">
              Connect USB
            </button>
          )}
          {bridgeState === 'unavailable' && !isConnected && (
            <button onClick={connectBridge} className="connect-button">
              Retry
            </button>
          )}
          {error && <p className="error-text">{error}</p>}
        </div>
      )}
      </>)}

      <nav className="bottom-nav" aria-label="Main navigation">
        <button
          className={activeTab === 'Home' || activeTab === 'Session' ? 'selected' : ''}
          onClick={() => setActiveTab('Home')}
        >
          <svg viewBox="0 0 40 40" aria-hidden="true">
            <circle cx="20" cy="12" r="8" />
            <path d="M5 35c1-9 7-14 15-14s14 5 15 14" />
          </svg>
          <span>Home</span>
        </button>

        <button
          className={activeTab === 'Train' || activeTab === 'Rank' ? 'selected' : ''}
          onClick={() => setActiveTab('Train')}
        >
          <svg viewBox="0 0 40 40" aria-hidden="true">
            <path d="M3 23h6l4-19c.5-2 3-2 3.5 0L21 35c.4 2 3 2 3.5 0L29 12c.4-2 3-2 3.5 0L35 23h3" />
          </svg>
          <span>Train</span>
        </button>


        <button
          className={activeTab === 'Device' ? 'selected' : ''}
          onClick={() => setActiveTab('Device')}
        >
          <svg viewBox="0 0 40 40" aria-hidden="true">
            <path d="M16.5 4h7l1.5 6c2.6 3 3.4 6.6 3 10.5-.4 4-1.6 7.5-1.6 11.5 0 2.2-1.6 4-3.8 4h-5.2c-2.2 0-3.8-1.8-3.8-4 0-4-1.2-7.5-1.6-11.5-.4-3.9.4-7.5 3-10.5z" />
            <path d="M15 10h10" />
            <circle cx="20" cy="17" r="1.2" />
          </svg>
          <span>Device</span>
        </button>
      </nav>

      {showWelcome && (
        <WelcomePage
          connected={isConnected}
          battery={battery}
          onStart={() => {
            setActiveTab('Train')
            setShowWelcome(false)
          }}
        />
      )}

      <div className="status-hidden" aria-live="polite">
        {status} · {isConnected
          ? 'sensor connected'
          : 'sensor disconnected'}
      </div>
    </main>
  )
}

export default App