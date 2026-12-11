import { useState } from 'react'
import { batteryLabel } from './battery.js'

const LEAVE_MS = 650

// 产品背面渲染图:放在 public/device.png(没有时显示一个白色的占位轮廓)
const DEVICE_IMAGE = '/device.png'

// 初始欢迎页(设备卡片样式):左上角产品名 + 电量 / 连接状态,中间产品图,右下角开始按钮。
// 点开始后淡出,进入 Train 页。
export default function WelcomePage({ onStart, connected, battery }) {
  const [leaving, setLeaving] = useState(false)
  const [imageFailed, setImageFailed] = useState(false)

  function handleStart() {
    if (leaving) return
    setLeaving(true)
    window.setTimeout(onStart, LEAVE_MS)
  }

  return (
    <section className={`welcome${leaving ? ' leaving' : ''}`} aria-label="Welcome">
      {/* 背景:浅桃色底 + 深陶土色水团 + 两侧的白色光晕,都在缓慢浮动 */}
      <div className="welcome-bg" aria-hidden="true">
        <span className="welcome-blob" />
        <span className="welcome-glow welcome-glow-left" />
        <span className="welcome-glow welcome-glow-right" />
        <span className="welcome-grain" />
      </div>

      <div className="status-bar welcome-status" aria-hidden="true">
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

      <div className="device-card">
        <header className="device-head">
          <p>Welcome to</p>
          <h1>BreatheTrainer</h1>
          <div className="device-status">
            {/* 电量:满格 = 正常;闪电 = 充电中(设备页的充电按钮);电量低时图标变红闪烁 */}
            <span className={`device-chip battery-${battery}`} title={`Battery: ${batteryLabel(battery, connected)}`}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <rect x="7" y="4" width="10" height="17" rx="2" />
                <path d="M10 2.5h4" />
                {battery === 'low' && <rect className="fill" x="9" y="16.5" width="6" height="2.5" rx=".6" />}
                {battery === 'charging' && <path className="fill" d="M12.8 7.5 10 13h2.4l-1.2 4.5L14 12h-2.4z" />}
                {(battery === 'ok' || battery === 'full' || battery === 'unknown') && <rect className="fill" x="9" y="6.5" width="6" height="12.5" rx=".6" />}
              </svg>
              <span>{batteryLabel(battery, connected)}</span>
            </span>
            {/* 连接:传感器有数据时点亮 */}
            <span className={`device-chip${connected ? ' on' : ' off'}`} title={connected ? 'Sensor connected' : 'Sensor not connected'}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 9.5a11.5 11.5 0 0 1 16 0" />
                <path d="M7 12.8a7 7 0 0 1 10 0" />
                <path d="M10 16a2.8 2.8 0 0 1 4 0" />
                <circle className="fill" cx="12" cy="19" r="1.2" />
              </svg>
              <span>{connected ? 'Connected' : 'Offline'}</span>
            </span>
          </div>
        </header>

        <div className="device-visual">
          {imageFailed ? (
            <span className="device-placeholder" aria-hidden="true" />
          ) : (
            <img src={DEVICE_IMAGE} alt="BreatheTrainer device" onError={() => setImageFailed(true)} />
          )}
        </div>

        <button type="button" className="device-start" onClick={handleStart} aria-label="Start">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 12h13M13 6l6 6-6 6" />
          </svg>
        </button>
      </div>
    </section>
  )
}
