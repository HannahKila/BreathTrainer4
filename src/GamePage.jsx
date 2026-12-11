import { useEffect, useRef, useState } from 'react'
import { REMOTE_HEARTBEAT_MS, REMOTE_TIMEOUT_MS, sendRemoteKey } from './remoteKey.js'

// 小游戏:Seed Drift —— 用气息托起一颗蒲公英种子,躲开地上的植物和上方垂下的藤蔓。
// 吹得越用力,种子飞得越高;不吹就慢慢落回地面。
// 没有设备时:按住空格键,或在画面上按住,也能让种子升起(方便测试)。

const BEST_KEY = 'breathTrainer.gameBest'

// 画面与手感
const GROUND_PAD = 30          // 地面离画布底部的距离
const TOP_PAD = 26             // 种子能到达的最高点离顶部的距离
const SEED_R = 15              // 种子碰撞半径
const START_SPEED = 140        // 起始速度(px/s)
const SPEED_GAIN = 5           // 每秒加速
const MAX_SPEED = 320
const SPRING = 26              // 种子追随目标高度的力度
const DAMPING = 8.5            // 阻尼:越大越不晃
const HOLD_BREATH = 0.62       // 按住空格 / 屏幕时模拟的气息大小
const START_BREATH = 0.18      // 准备阶段:吹到这个程度就开始

const COLORS = {
  ink: '#3b2a24',
  accent: '#d9674a',
  soft: '#8a6f65',
  bush: '#b9543c',
  bushDark: '#9c4330',
  vine: '#e3a691',
  vineDark: '#cf8a74',
  hill: 'rgba(217, 103, 74, 0.08)'
}

function loadBest() {
  try {
    return Number(window.localStorage.getItem(BEST_KEY)) || 0
  } catch {
    return 0
  }
}

function saveBest(value) {
  try {
    window.localStorage.setItem(BEST_KEY, String(value))
  } catch {
    // ignore
  }
}

const rand = (min, max) => min + Math.random() * (max - min)

// 生成一个障碍物。elapsed:已经玩了多少秒,越往后花样越多
function makeObstacle(x, elapsed, H) {
  const ground = H - GROUND_PAD
  const top = TOP_PAD
  const range = ground - top
  const kinds = ['bush']
  if (elapsed > 12) kinds.push('vine')
  if (elapsed > 25) kinds.push('gate')
  const kind = kinds[Math.floor(Math.random() * kinds.length)]

  if (kind === 'bush') {
    const h = rand(0.22, 0.58) * range
    return { kind, x, w: rand(30, 52), parts: [{ y: ground - h, h }] }
  }
  if (kind === 'vine') {
    // 从顶部垂下,下面至少留出一段可以低飞的空间
    const h = rand(0.3, 0.62) * range
    return { kind, x, w: rand(40, 64), parts: [{ y: 0, h: top + h }] }
  }
  // gate:上下都有,中间留一个缺口 —— 要稳稳地保持在某个高度
  const gap = rand(0.34, 0.42) * range
  const center = rand(top + gap / 2 + 10, ground - gap / 2 - 10)
  return {
    kind,
    x,
    w: rand(34, 44),
    parts: [
      { y: 0, h: center - gap / 2 },
      { y: center + gap / 2, h: ground - (center + gap / 2) }
    ]
  }
}

function circleHitsRect(cx, cy, r, rx, ry, rw, rh) {
  const nx = Math.max(rx, Math.min(cx, rx + rw))
  const ny = Math.max(ry, Math.min(cy, ry + rh))
  return (cx - nx) ** 2 + (cy - ny) ** 2 < r * r
}

// ---------- 绘制 ----------

function drawSeed(ctx, x, y, tilt, breath, t) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(tilt)
  ctx.scale(1.4, 1.4)
  // 绒毛
  const spokes = 11
  ctx.strokeStyle = 'rgba(205, 150, 130, 0.9)'
  ctx.fillStyle = '#fffaf6'
  ctx.lineWidth = 1.3
  for (let i = 0; i < spokes; i++) {
    const a = -Math.PI / 2 + ((i - (spokes - 1) / 2) / (spokes - 1)) * 2.3
    const wobble = Math.sin(t * 6 + i) * 0.04 * (0.4 + breath)
    const len = 15 + (i % 2) * 3
    const ex = Math.cos(a + wobble) * len
    const ey = Math.sin(a + wobble) * len
    ctx.beginPath()
    ctx.moveTo(0, -2)
    ctx.lineTo(ex, ey - 2)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(ex, ey - 2, 2, 0, Math.PI * 2)
    ctx.fill()
  }
  // 绒毛的描边,让它在浅色背景上看得清
  ctx.strokeStyle = 'rgba(217, 103, 74, 0.55)'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.arc(0, -2, 17.5, -Math.PI * 0.86, -Math.PI * 0.14)
  ctx.stroke()
  // 细茎 + 种子
  ctx.strokeStyle = COLORS.soft
  ctx.lineWidth = 1.4
  ctx.beginPath()
  ctx.moveTo(0, -2)
  ctx.lineTo(0, 9)
  ctx.stroke()
  ctx.fillStyle = COLORS.accent
  ctx.beginPath()
  ctx.ellipse(0, 12, 3.2, 5, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

function roundedRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + w, y, x + w, y + h, rr)
  ctx.arcTo(x + w, y + h, x, y + h, rr)
  ctx.arcTo(x, y + h, x, y, rr)
  ctx.arcTo(x, y, x + w, y, rr)
  ctx.closePath()
}

function drawBush(ctx, x, y, w, h) {
  // 圆润的植物:主体 + 顶上几个圆鼓包
  const grad = ctx.createLinearGradient(0, y, 0, y + h)
  grad.addColorStop(0, COLORS.bush)
  grad.addColorStop(1, COLORS.bushDark)
  ctx.fillStyle = grad
  roundedRect(ctx, x, y + 8, w, h - 8, 10)
  ctx.fill()
  const bumps = Math.max(2, Math.round(w / 18))
  for (let i = 0; i < bumps; i++) {
    const bx = x + (w / bumps) * (i + 0.5)
    ctx.beginPath()
    ctx.arc(bx, y + 10, w / bumps / 1.5, Math.PI, 0)
    ctx.fill()
  }
  // 高光
  ctx.fillStyle = 'rgba(255, 220, 200, 0.18)'
  roundedRect(ctx, x + 5, y + 14, 5, Math.max(0, h - 26), 3)
  ctx.fill()
}

function drawVine(ctx, x, y, w, h) {
  // 从上方垂下的柔软藤蔓:底部圆润,带几颗小叶
  const grad = ctx.createLinearGradient(0, y, 0, y + h)
  grad.addColorStop(0, COLORS.vineDark)
  grad.addColorStop(1, COLORS.vine)
  ctx.fillStyle = grad
  roundedRect(ctx, x, y - 20, w, h + 20, 16)
  ctx.fill()
  ctx.fillStyle = 'rgba(255, 245, 238, 0.35)'
  for (let ly = y + 24; ly < y + h - 14; ly += 30) {
    ctx.beginPath()
    ctx.ellipse(x + w * 0.3, ly, 4, 8, -0.5, 0, Math.PI * 2)
    ctx.fill()
  }
}

// ---------- 组件 ----------

export default function GamePage({ breathRef, remoteKeyRef, connected, onFinish, onShowRank }) {
  const wrapRef = useRef(null)
  const canvasRef = useRef(null)
  const holdRef = useRef(false)
  // 本局被接管后完全不读传感器(下一局 Play again 时恢复)
  const mockRef = useRef(false)
  const pDownRef = useRef(false)
  const spaceDownRef = useRef(false)
  const pointerDownRef = useRef(false)
  const gameRef = useRef(null)
  // 每局结束时记录距离(排行榜用);用 ref 以免主循环拿到旧的回调
  const onFinishRef = useRef(onFinish)
  onFinishRef.current = onFinish
  const [phase, setPhase] = useState('ready') // ready | playing | over
  const [score, setScore] = useState(0)
  const [best, setBest] = useState(loadBest)
  const [newBest, setNewBest] = useState(false)

  function resetGame() {
    gameRef.current = {
      phase: 'ready',
      alt: 0,
      vAlt: 0,
      obstacles: [],
      puffs: [],
      distance: 0,
      speed: START_SPEED,
      elapsed: 0,
      nextGap: 260,
      scroll: 0,
      lastScoreAt: 0,
      sensorOff: false // 本局一旦被接管就不再读传感器,下一局重置
    }
    mockRef.current = false
    setPhase('ready')
    setScore(0)
    setNewBest(false)
  }

  // 主循环
  useEffect(() => {
    resetGame()
    const canvas = canvasRef.current
    const ctx = canvas.getContext('2d')
    let W = 0
    let H = 0
    let raf = 0
    let last = performance.now()
    let smooth = 0

    function resize() {
      const rect = wrapRef.current.getBoundingClientRect()
      const dpr = window.devicePixelRatio || 1
      W = rect.width
      H = rect.height
      canvas.width = Math.round(W * dpr)
      canvas.height = Math.round(H * dpr)
      canvas.style.width = `${W}px`
      canvas.style.height = `${H}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(wrapRef.current)

    function frame(now) {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const g = gameRef.current
      const t = now / 1000

      // 当前气息:传感器 和 按住测试 取较大值,再轻微平滑
      // 其它设备按住接管键:和本机按下一样
      const remote = remoteKeyRef?.current
      const remoteDown = Boolean(remote?.down) && now - remote.at < REMOTE_TIMEOUT_MS
      if (remoteDown && !mockRef.current) {
        mockRef.current = true
        g.sensorOff = true
      }
      const sensor = g.sensorOff || mockRef.current ? 0 : breathRef.current ?? 0
      const held = holdRef.current || remoteDown
      const raw = Math.max(sensor, held ? HOLD_BREATH : 0)
      smooth += (raw - smooth) * Math.min(1, dt * 14)
      const breath = Math.max(0, Math.min(1, smooth))

      const ground = H - GROUND_PAD
      const maxAlt = ground - TOP_PAD - SEED_R * 2
      const seedX = Math.max(60, W * 0.22)

      if (g.phase === 'ready' && breath > START_BREATH) {
        g.phase = 'playing'
        setPhase('playing')
      }

      if (g.phase !== 'over') {
        // 种子追随“气息对应的高度”,有一点惯性
        const target = breath * maxAlt
        const acc = (target - g.alt) * SPRING - g.vAlt * DAMPING
        g.vAlt += acc * dt
        g.alt = Math.max(0, Math.min(maxAlt, g.alt + g.vAlt * dt))
        if (g.alt === 0 && g.vAlt < 0) g.vAlt = 0
      }

      if (g.phase === 'playing') {
        g.elapsed += dt
        g.speed = Math.min(MAX_SPEED, START_SPEED + g.elapsed * SPEED_GAIN)
        const dx = g.speed * dt
        g.distance += dx
        g.scroll += dx

        // 生成 / 移动障碍物
        g.nextGap -= dx
        if (g.nextGap <= 0) {
          g.obstacles.push(makeObstacle(W + 20, g.elapsed, H))
          g.nextGap = rand(210, 330) * (g.speed / START_SPEED) ** 0.55
        }
        for (const o of g.obstacles) o.x -= dx
        g.obstacles = g.obstacles.filter(o => o.x + o.w > -20)

        // 碰撞(稍微宽容一点)
        const seedY = ground - SEED_R - g.alt
        const r = SEED_R - 2
        const hit = g.obstacles.some(o =>
          o.parts.some(p => circleHitsRect(seedX, seedY, r, o.x + 3, p.y + 3, o.w - 6, p.h - 6))
        )
        if (hit) {
          g.phase = 'over'
          const finalScore = Math.floor(g.distance / 10)
          setScore(finalScore)
          setPhase('over')
          if (finalScore > 0) onFinishRef.current?.(finalScore)
          const previousBest = loadBest()
          if (finalScore > previousBest) {
            saveBest(finalScore)
            setBest(finalScore)
            setNewBest(true)
          }
        } else if (now - g.lastScoreAt > 100) {
          g.lastScoreAt = now
          setScore(Math.floor(g.distance / 10))
        }

        // 吹气时种子后面飘出小气泡
        if (breath > 0.15 && Math.random() < breath * 0.9) {
          g.puffs.push({ x: seedX - 10, y: seedY + rand(-6, 10), life: 1, r: rand(1.5, 3.5) })
        }
      }
      for (const p of g.puffs) {
        p.x -= (g.phase === 'playing' ? g.speed : 40) * dt * 0.9
        p.life -= dt * 1.4
      }
      g.puffs = g.puffs.filter(p => p.life > 0)

      // ---------- 画 ----------
      ctx.clearRect(0, 0, W, H)

      // 远处的山丘(视差)
      ctx.fillStyle = COLORS.hill
      ctx.beginPath()
      ctx.moveTo(0, ground)
      for (let x = 0; x <= W + 10; x += 10) {
        const wx = x + g.scroll * 0.25
        ctx.lineTo(x, ground - 46 - Math.sin(wx / 90) * 18 - Math.sin(wx / 37) * 6)
      }
      ctx.lineTo(W, ground)
      ctx.closePath()
      ctx.fill()

      // 地面
      ctx.strokeStyle = 'rgba(138, 111, 101, 0.45)'
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.moveTo(0, ground + 0.5)
      ctx.lineTo(W, ground + 0.5)
      ctx.stroke()
      ctx.fillStyle = 'rgba(138, 111, 101, 0.35)'
      const dashOffset = g.scroll % 26
      for (let x = -dashOffset; x < W; x += 26) {
        ctx.fillRect(x, ground + 8, 8, 2)
        ctx.fillRect(x + 13, ground + 15, 4, 2)
      }

      // 障碍物
      for (const o of g.obstacles) {
        for (const p of o.parts) {
          if (p.y <= 0) drawVine(ctx, o.x, p.y, o.w, p.h)
          else drawBush(ctx, o.x, p.y, o.w, p.h)
        }
      }

      // 气泡
      for (const p of g.puffs) {
        ctx.fillStyle = `rgba(217, 103, 74, ${p.life * 0.35})`
        ctx.beginPath()
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2)
        ctx.fill()
      }

      // 种子
      const seedY = ground - SEED_R - g.alt
      const tilt = Math.max(-0.35, Math.min(0.35, -g.vAlt / 600))
      drawSeed(ctx, seedX, seedY, tilt, breath, t)

      // 左侧的气息条
      const barH = ground - TOP_PAD
      ctx.fillStyle = 'rgba(217, 103, 74, 0.12)'
      roundedRect(ctx, 10, TOP_PAD, 5, barH, 3)
      ctx.fill()
      ctx.fillStyle = COLORS.accent
      roundedRect(ctx, 10, TOP_PAD + barH * (1 - breath), 5, barH * breath, 3)
      ctx.fill()

      raf = window.requestAnimationFrame(frame)
    }
    raf = window.requestAnimationFrame(frame)

    // 按住 = 吹气
    let remoteTimer = 0
    function onKey(event) {
      const isP = event.code === 'KeyP' || event.key === 'p' || event.key === 'P'
      if (event.code !== 'Space' && !isP) return
      event.preventDefault()
      const down = event.type === 'keydown'
      if (isP) {
        // 接管:这一局之后只听按键
        if (down) {
          mockRef.current = true
          if (gameRef.current) gameRef.current.sensorOff = true
        }
        // 同步给其它设备(按住时持续发送,松开时发一次)
        if (down && !pDownRef.current) {
          sendRemoteKey(true)
          clearInterval(remoteTimer)
          remoteTimer = setInterval(() => sendRemoteKey(true), REMOTE_HEARTBEAT_MS)
        } else if (!down && pDownRef.current) {
          clearInterval(remoteTimer)
          sendRemoteKey(false)
        }
        pDownRef.current = down
      } else {
        spaceDownRef.current = down
      }
      holdRef.current = pDownRef.current || spaceDownRef.current || pointerDownRef.current
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKey)

    return () => {
      if (pDownRef.current) sendRemoteKey(false)
      clearInterval(remoteTimer)
      window.cancelAnimationFrame(raf)
      observer.disconnect()
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKey)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const hold = on => () => {
    pointerDownRef.current = on
    holdRef.current = pDownRef.current || spaceDownRef.current || on
  }

  return (
    <section className="game-page" aria-label="Seed Drift game">
      <header className="rank-header">
        <div>
          <h1>Seed Drift</h1>
          <p>Breathe to float</p>
        </div>
        <button type="button" className="icon-button" onClick={onShowRank} aria-label="Ranking">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 20V13h4v7M10 20V6h4v14M16 20v-9h4v9" />
          </svg>
        </button>
      </header>

      <div className="game-scores">
        <div className="game-score glass">
          <span>Distance</span>
          <strong>{score} m</strong>
        </div>
        <div className="game-score glass">
          <span>Best</span>
          <strong>{best} m</strong>
        </div>
      </div>

      <div
        ref={wrapRef}
        className="game-stage glass"
        onPointerDown={hold(true)}
        onPointerUp={hold(false)}
        onPointerLeave={hold(false)}
        onPointerCancel={hold(false)}
      >
        <canvas ref={canvasRef} />

        {phase === 'ready' && (
          <div className="game-overlay">
            <strong>Blow to start</strong>
            <span>Blow harder to rise, ease off to sink.<br />Dodge the plants and the vines.</span>
          </div>
        )}
        {phase === 'over' && (
          <div className="game-overlay over">
            <strong>{newBest ? 'New best!' : 'Oops!'}</strong>
            <span>You drifted {score} m</span>
            <button
              type="button"
              className="game-again"
              onPointerDown={event => event.stopPropagation()}
              onClick={resetGame}
            >
              Play again
            </button>
            <button
              type="button"
              className="game-rank"
              onPointerDown={event => event.stopPropagation()}
              onClick={onShowRank}
            >
              See ranking
            </button>
          </div>
        )}
      </div>

      <p className="game-hint">
        {connected
          ? 'Steady breath = steady height.'
          : 'No device? Hold Space or press and hold the game to rise.'}
      </p>
    </section>
  )
}
