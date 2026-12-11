// 在多台设备之间同步“接管”按键:一台设备按下,其它打开着的页面(比如手机)也跟着动
export const CLIENT_ID = Math.random().toString(36).slice(2, 10)

// 按住时每隔一段时间重发一次;收到方超过 REMOTE_TIMEOUT_MS 没收到就当作已松开
export const REMOTE_HEARTBEAT_MS = 250
export const REMOTE_TIMEOUT_MS = 800

export function sendRemoteKey(down) {
  fetch('/sensor/remote', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ down, from: CLIENT_ID })
  }).catch(() => {})
}
