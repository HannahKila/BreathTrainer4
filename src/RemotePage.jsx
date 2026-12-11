import { useEffect, useRef, useState } from 'react'
import { REMOTE_HEARTBEAT_MS, sendRemoteKey } from './remoteKey.js'

// 遥控页(地址加 #remote 打开):按住按钮,电脑上的游戏就像按住 P 一样被接管
export default function RemotePage() {
  const [down, setDown] = useState(false)
  const timerRef = useRef(0)
  const downRef = useRef(false)

  function press(on) {
    if (downRef.current === on) return
    downRef.current = on
    setDown(on)
    clearInterval(timerRef.current)
    sendRemoteKey(on)
    if (on) timerRef.current = setInterval(() => sendRemoteKey(true), REMOTE_HEARTBEAT_MS)
    navigator.vibrate?.(on ? 12 : 0)
  }

  // 切到后台 / 离开页面时当作松开
  useEffect(() => {
    const release = () => press(false)
    const onVisibility = () => document.hidden && release()
    window.addEventListener('blur', release)
    window.addEventListener('pagehide', release)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      release()
      window.removeEventListener('blur', release)
      window.removeEventListener('pagehide', release)
      document.removeEventListener('visibilitychange', onVisibility)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <main className="remote-page">
      <header>
        <h1>Seed Drift</h1>
        <p>Remote</p>
      </header>
      <button
        type="button"
        className={`remote-button${down ? ' down' : ''}`}
        aria-pressed={down}
        onPointerDown={event => {
          event.currentTarget.setPointerCapture?.(event.pointerId)
          press(true)
        }}
        onPointerUp={() => press(false)}
        onPointerCancel={() => press(false)}
        onLostPointerCapture={() => press(false)}
        onContextMenu={event => event.preventDefault()}
      >
        <span>{down ? 'Rising' : 'Hold'}</span>
      </button>
      <p className="remote-hint">Hold to float · release to sink</p>
    </main>
  )
}
