// 电量显示文字(开始页和设备页共用)
// battery: 'charging' | 'low' | 'unknown'
export function batteryLabel(battery, connected) {
  if (battery === 'charging') return 'Charging'
  if (battery === 'low') return 'Low · charge me'
  return connected ? 'USB powered' : '—'
}
