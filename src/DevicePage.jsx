import { useEffect, useState } from 'react'
import { batteryLabel } from './battery.js'

// 灵敏度档位:乘在气压上,只影响曲线的高度(越高 = 轻轻吹也能画得很高)
export const SENSITIVITY_MIN = 0.5
export const SENSITIVITY_MAX = 2
const PING_INTERVAL_MS = 2000

function sensitivityLabel(value) {
  if (value < 0.85) return 'Low'
  if (value <= 1.25) return 'Medium'
  return 'High'
}

// 每 2 秒向运行 npm run dev 的电脑问一次:
// ping = 浏览器 → 电脑来回的时间;rate = Arduino 每秒送来多少个读数
function usePing() {
  const [info, setInfo] = useState({ ping: null, rate: null, port: null, reachable: true })

  useEffect(() => {
    let cancelled = false
    async function measure() {
      const started = performance.now()
      try {
        const response = await fetch(`/sensor/ping?t=${Date.now()}`, { cache: 'no-store' })
        const data = await response.json()
        if (cancelled) return
        setInfo({
          ping: Math.round(performance.now() - started),
          rate: data.connected ? data.rate : null,
          port: data.port,
          reachable: true
        })
      } catch {
        if (!cancelled) setInfo({ ping: null, rate: null, port: null, reachable: false })
      }
    }
    measure()
    const timer = window.setInterval(measure, PING_INTERVAL_MS)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [])

  return info
}

export default function DevicePage({ connected, battery, onToggleCharging, sensitivity, onSensitivityChange }) {
  const { ping, rate, port, reachable } = usePing()
  const pingQuality = ping === null ? '' : ping < 60 ? 'good' : ping < 150 ? 'ok' : 'slow'

  const rows = [
    {
      label: 'Status',
      value: connected ? 'Connected' : 'Offline',
      tone: connected ? 'good' : 'off'
    },
    {
      label: 'Battery',
      value: batteryLabel(battery, connected),
      tone: battery === 'charging' ? 'good' : battery === 'low' ? 'low' : ''
    },
    {
      label: 'Ping',
      value: ping === null ? '—' : `${ping} ms`,
      tone: pingQuality
    },
    { label: 'Sample rate', value: rate ? `${rate} Hz` : '—' },
    {
      label: 'Port',
      value: port ? port.replace('/dev/', '') : reachable ? 'Not found' : 'Bridge offline'
    }
  ]

  return (
    <section className="device-page" aria-label="Device">
      <header className="rank-header">
        <div>
          <h1>My Device</h1>
          <p>BreatheTrainer</p>
        </div>
      </header>

      <div className="device-hero">
        <img src="/device.png" alt="BreatheTrainer device" />
        {/* 充电按钮:点一下开始充电,再点一下停止 */}
        <button
          type="button"
          className={`charge-button${battery === 'charging' ? ' active' : ''}`}
          onClick={onToggleCharging}
          disabled={!connected}
          aria-pressed={battery === 'charging'}
          aria-label={battery === 'charging' ? 'Stop charging' : 'Charge'}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M13.5 2.5 6 13.5h5l-1 8 7.5-11h-5z" />
          </svg>
          <span>{battery === 'charging' ? 'Charging' : 'Charge'}</span>
        </button>
      </div>

      <div className="param-card glass">
        <div className="param-row param-slider">
          <div className="param-head">
            <span>Sensitivity</span>
            <b>{sensitivityLabel(sensitivity)} · {sensitivity.toFixed(1)}×</b>
          </div>
          <input
            type="range"
            min={SENSITIVITY_MIN}
            max={SENSITIVITY_MAX}
            step="0.1"
            value={sensitivity}
            onChange={event => onSensitivityChange(Number(event.target.value))}
            style={{ '--fill': `${((sensitivity - SENSITIVITY_MIN) / (SENSITIVITY_MAX - SENSITIVITY_MIN)) * 100}%` }}
            aria-label="Sensitivity"
          />
          <div className="param-scale">
            <span>Low</span>
            <span>High</span>
          </div>
        </div>
      </div>

      <ul className="param-card glass param-list">
        {rows.map(row => (
          <li key={row.label} className="param-row">
            <span>{row.label}</span>
            <b className={row.tone ? `tone-${row.tone}` : ''}>
              {row.tone && <i className="tone-dot" />}
              {row.value}
            </b>
          </li>
        ))}
      </ul>
    </section>
  )
}
