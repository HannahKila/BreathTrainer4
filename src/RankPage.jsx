import { useState } from 'react'
import CurveThumb from './CurveThumb.jsx'

const PERIODS = [
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'This Week' },
  { key: 'all', label: 'All Time' }
]

// 演示用的其他玩家。目前没有服务器,排行榜里的其他人是写死的示例数据;
// 接入后端后,把这里换成从服务器取回的数据即可。
//
// 排名按小游戏 Seed Drift 的最远距离(米)。分数跟着玩家走,让玩家大约排第 2 或第 3 名:
// factor 是相对玩家最好成绩的倍数(大于 1 = 排在玩家前面)。
// 玩家还没有成绩时,用 fallback 的固定距离。
const DEMO_PLAYERS = [
  { name: 'Alex', factor: { today: 1.12, week: 1.18, all: 1.1 }, fallback: 180, seed: 1 },
  { name: 'John', factor: { today: 0.93, week: 1.06, all: 0.9 }, fallback: 150, seed: 2 },
  { name: 'May', factor: { today: 0.82, week: 0.88, all: 0.8 }, fallback: 120, seed: 3 },
  { name: 'Philip', factor: { today: 0.68, week: 0.72, all: 0.66 }, fallback: 90, seed: 4 },
  { name: 'Lina', factor: { today: 0.52, week: 0.55, all: 0.5 }, fallback: 60, seed: 5 }
]

function demoScore(player, period, myScore) {
  if (myScore === null) return player.fallback
  return Math.max(1, Math.round(myScore * player.factor[period]))
}

// 根据种子生成一条稳定的示例曲线(每次渲染都一样):每局距离的起伏
function demoCurve(seed) {
  return Array.from({ length: 12 }, (_, i) => {
    const t = i / 11
    return 0.45 + t * 0.25 + Math.sin(t * 7 + seed * 1.7) * 0.18 + Math.sin(t * 17 + seed) * 0.08
  })
}

// 玩家自己的小曲线:这段时间里每局的距离(按 0~1 缩放)
function runsCurve(distances) {
  if (distances.length === 0) return []
  if (distances.length === 1) return [0.5, 0.5]
  const max = Math.max(...distances)
  return distances.map(d => 0.15 + (d / max) * 0.75)
}

function periodStart(key) {
  const now = new Date()
  if (key === 'today') {
    now.setHours(0, 0, 0, 0)
    return now.getTime()
  }
  if (key === 'week') {
    now.setHours(0, 0, 0, 0)
    now.setDate(now.getDate() - ((now.getDay() + 6) % 7))
    return now.getTime()
  }
  return 0
}

// 曲线图:这段时间里每一局的距离,按时间先后排列
const CHART_W = 340
const CHART_H = 130
const PAD_L = 10

const PAD_R = 8
const PAD_Y = 12

// 把每一局的距离换成图上的点:横向铺满整个图,纵向按这段时间的最远/最近距离自动缩放
function trendPoints(values) {
  if (values.length === 0) return []
  const pad = Math.max(5, (Math.max(...values) - Math.min(...values)) * 0.15)
  const lo = Math.max(0, Math.min(...values) - pad)
  const hi = Math.max(...values) + pad
  const span = Math.max(hi - lo, 10)
  const mid = (lo + hi) / 2
  const bottom = mid - span / 2
  const width = CHART_W - PAD_L - PAD_R
  return values.map((v, i) => ({
    x: values.length === 1 ? PAD_L + width / 2 : PAD_L + (i / (values.length - 1)) * width,
    y: CHART_H - PAD_Y - ((v - bottom) / span) * (CHART_H - PAD_Y * 2)
  }))
}

function trendPath(points) {
  if (points.length === 0) return ''
  if (points.length === 1) {
    const { y } = points[0]
    return `M ${PAD_L} ${y} L ${CHART_W - PAD_R} ${y}`
  }
  let d = `M ${points[0].x} ${points[0].y}`
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]
    const b = points[i + 1]
    const mx = (a.x + b.x) / 2
    d += ` C ${mx} ${a.y} ${mx} ${b.y} ${b.x} ${b.y}`
  }
  return d
}

// 横轴刻度:第几局,最多显示 5 个
function trendTicks(count) {
  if (count === 0) return []
  if (count === 1) return [{ label: 1, left: 50 }]
  const step = Math.max(1, Math.ceil((count - 1) / 4))
  const ticks = []
  for (let i = 0; i < count; i += step) ticks.push(i)
  if (ticks[ticks.length - 1] !== count - 1) {
    if (count - 1 - ticks[ticks.length - 1] < step / 2) ticks.pop()
    ticks.push(count - 1)
  }
  const width = CHART_W - PAD_L - PAD_R
  return ticks.map(i => ({ label: i + 1, left: ((PAD_L + (i / (count - 1)) * width) / CHART_W) * 100 }))
}

export default function RankPage({ runs, profile, onBack }) {
  const [period, setPeriod] = useState('today')
  const since = periodStart(period)
  const periodRuns = runs
    .filter(run => run.date >= since)
    .sort((a, b) => a.date - b.date)

  const scores = periodRuns.map(run => run.distance)
  const bestDistance = scores.length > 0 ? Math.max(...scores) : null

  const me = bestDistance !== null && {
    name: profile.name.trim() || 'You',
    score: bestDistance,
    curve: runsCurve(scores),
    isMe: true
  }

  const rows = [
    ...DEMO_PLAYERS.map(player => {
      const score = demoScore(player, period, me ? me.score : null)
      return { name: player.name, score, curve: demoCurve(player.seed) }
    }),
    ...(me ? [me] : [])
  ].sort((a, b) => b.score - a.score || (b.isMe ? 1 : 0) - (a.isMe ? 1 : 0))

  const points = trendPoints(scores)
  const ticks = trendTicks(scores.length)

  return (
    <section className="rank-page" aria-label="Seed Drift ranking">
      <header className="rank-header">
        <div>
          <h1>Seed Drift</h1>
          <p>Distance Ranking</p>
        </div>
        <button type="button" className="icon-button" onClick={onBack} aria-label="Back to game">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M20 12H5M11 6l-6 6 6 6" />
          </svg>
        </button>
      </header>

      <div className="segmented" role="tablist" aria-label="Ranking period">
        {PERIODS.map(item => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={period === item.key}
            className={period === item.key ? 'active' : ''}
            onClick={() => setPeriod(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="trend-chart">
        <svg viewBox={`0 0 ${CHART_W} ${CHART_H}`} preserveAspectRatio="none" aria-hidden="true">
          {Array.from({ length: 12 }, (_, i) => (
            <line
              key={`v${i}`}
              className="trend-grid"
              x1={PAD_L + (i / 11) * (CHART_W - PAD_L - 8)}
              x2={PAD_L + (i / 11) * (CHART_W - PAD_L - 8)}
              y1="0"
              y2={CHART_H}
            />
          ))}
          {Array.from({ length: 5 }, (_, i) => (
            <line
              key={`h${i}`}
              className="trend-grid"
              x1="0"
              x2={CHART_W}
              y1={(i / 4) * (CHART_H - 2) + 1}
              y2={(i / 4) * (CHART_H - 2) + 1}
            />
          ))}
          <path className="trend-line" d={trendPath(points)} />
        </svg>
        {points.length > 0 && (
          <span
            className="trend-dot"
            style={{
              left: `${(points[points.length - 1].x / CHART_W) * 100}%`,
              top: `${(points[points.length - 1].y / CHART_H) * 130}px`
            }}
          />
        )}
        <div className="trend-ticks">
          {ticks.map(tick => (
            <span key={tick.label} style={{ left: `${tick.left}%` }}>{tick.label}</span>
          ))}
        </div>
        {scores.length === 0 && (
          <p className="trend-empty">No games {period === 'all' ? 'yet' : 'in this period'}</p>
        )}
      </div>

      <ol className="rank-list">
        {rows.map((row, index) => (
          <li key={row.name + (row.isMe ? '-me' : '')} className={`rank-row${row.isMe ? ' me glass' : ''}`}>
            <span className="rank-pos">{index + 1}</span>
            <span className="rank-name">{row.name}</span>
            <span className="rank-score">{row.score} m</span>
            <CurveThumb curve={row.curve} id={`rank-${index}`} plain />
          </li>
        ))}
      </ol>
      {!me && (
        <p className="empty-note">Play Seed Drift {period === 'today' ? 'today' : period === 'week' ? 'this week' : ''} to join the ranking.</p>
      )}
    </section>
  )
}
