// 电量显示文字(开始页和设备页共用)
// battery: 'ok' | 'full' | 'charging' | 'low' | 'unknown'
export const BATTERY_STATES = ['ok', 'full', 'charging', 'low']

export function batteryLabel(battery, connected) {
  if (battery === 'charging') return 'Charging'
  if (battery === 'low') return 'Low · charge me'
  if (battery === 'full') return 'Full'
  if (battery === 'ok') return 'Good'
  return connected ? 'USB powered' : '—'
}

// 让 Arduino 开始 / 停止充电(灯常亮,20 秒后“充满”熄灭)
export async function sendChargeCommand(on) {
  const response = await fetch('/sensor/command', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ command: on ? 'CHARGE ON' : 'CHARGE OFF' })
  })
  const { ok } = await response.json()
  return ok
}
