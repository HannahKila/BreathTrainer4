import { useRef, useState } from 'react'
import BlurArt from './BlurArt.jsx'
import CurveThumb from './CurveThumb.jsx'
import { formatDate } from './storage.js'

// 主页默认只显示最近两条历史记录,点 Show all 展开
const HISTORY_PREVIEW = 2

const WEEKDAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN']

// 演示用的打卡:今天之前的第 1、3 天显示为已打卡(淡红色)。
// 真实练习记录的日子也会自动变成淡红色;不需要演示数据时把数组清空即可。
const DEMO_CHECKIN_DAYS_AGO = [1, 3]

// Courses 卡片(大小交错的排列,和设计稿一致)
// art:每张卡片的模糊背景画面(样式见 App.css 的 .art-xxx)
const COURSES = [
  { title: 'Steady Breath', note: 'Keep the line flat', size: 'wide', art: 'steady' },
  { title: 'Long Exhale', note: '10s', size: 'narrow', art: 'exhale' },
  { title: 'Warm-up', note: '3 min', size: 'narrow', art: 'warmup' },
  { title: 'Wave Control', note: 'Rise and fall smoothly', size: 'wide', art: 'wave' }
]

function sameDay(a, b) {
  return a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
}

// 本周一到周日的日期
function currentWeek(today = new Date()) {
  const monday = new Date(today)
  monday.setHours(0, 0, 0, 0)
  monday.setDate(today.getDate() - ((today.getDay() + 6) % 7))
  return WEEKDAYS.map((label, i) => {
    const date = new Date(monday)
    date.setDate(monday.getDate() + i)
    return { label, date }
  })
}

// 把选择的头像图片缩小到 160px 再保存,避免占满 localStorage
function resizeImage(file, size = 160) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = reject
    reader.onload = () => {
      const img = new Image()
      img.onerror = reject
      img.onload = () => {
        const canvas = document.createElement('canvas')
        canvas.width = size
        canvas.height = size
        const ctx = canvas.getContext('2d')
        const side = Math.min(img.width, img.height)
        ctx.drawImage(
          img,
          (img.width - side) / 2,
          (img.height - side) / 2,
          side,
          side,
          0,
          0,
          size,
          size
        )
        resolve(canvas.toDataURL('image/jpeg', 0.85))
      }
      img.src = reader.result
    }
    reader.readAsDataURL(file)
  })
}

export default function HomePage({ profile, onProfileChange, history, onStart }) {
  const fileRef = useRef(null)
  const [editingName, setEditingName] = useState(false)
  const [showAllHistory, setShowAllHistory] = useState(false)
  const name = profile.name.trim()

  const today = new Date()
  const startOfToday = new Date(today)
  startOfToday.setHours(0, 0, 0, 0)
  const week = currentWeek(today).map(day => {
    const daysAgo = Math.round((startOfToday - day.date) / 86400000)
    return {
      ...day,
      isToday: daysAgo === 0,
      isFuture: daysAgo < 0,
      trained:
        DEMO_CHECKIN_DAYS_AGO.includes(daysAgo) ||
        history.some(item => sameDay(new Date(item.date), day.date))
    }
  })

  async function handleAvatar(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const avatar = await resizeImage(file)
      onProfileChange({ ...profile, avatar })
    } catch {
      // 图片读取失败时保持原头像
    }
  }

  return (
    <section className="home-page" aria-label="Home">
      <header className="home-header">
        {editingName ? (
          <input
            className="greeting-input"
            autoFocus
            value={profile.name}
            placeholder="Your name"
            maxLength={20}
            onChange={event => onProfileChange({ ...profile, name: event.target.value })}
            onBlur={() => setEditingName(false)}
            onKeyDown={event => event.key === 'Enter' && setEditingName(false)}
            aria-label="Your name"
          />
        ) : (
          <button
            type="button"
            className="greeting"
            onClick={() => setEditingName(true)}
            title="Tap to edit your name"
          >
            Hi, {name || 'there'}
          </button>
        )}

        <button
          type="button"
          className="home-avatar"
          onClick={() => fileRef.current?.click()}
          aria-label="Change avatar"
        >
          {profile.avatar && <img src={profile.avatar} alt="" />}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={handleAvatar}
        />
      </header>

      {/* 本周:练习过的日子高亮 */}
      <div className="week-strip" role="list" aria-label="This week">
        {week.map(day => (
          <div
            key={day.label}
            role="listitem"
            className={`week-day${day.trained ? ' trained' : ''}${day.isToday ? ' today' : ''}${day.isFuture ? ' future' : ''}`}
          >
            <span className="week-label">{day.label}</span>
            <span className="week-date glass">{day.date.getDate()}</span>
          </div>
        ))}
      </div>

      {/* 演示图板:点 Start now 进入曲线训练(稳定度练习) */}
      <button type="button" className="hero-board" onClick={onStart}>
        <BlurArt variant="hero" />
        <span className="hero-copy">
          <span className="hero-kicker">Today&apos;s session</span>
          <span className="hero-title">
            Every Breath<br />
            <b>Finds Its Rhythm.</b>
          </span>
        </span>
        <span className="hero-cta">
          Start now
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 12h13M13 6l6 6-6 6" />
          </svg>
        </span>
      </button>

      <div className="section-head">
        <h2 className="section-title">History</h2>
        {history.length > HISTORY_PREVIEW && (
          <button
            type="button"
            className="section-toggle"
            onClick={() => setShowAllHistory(v => !v)}
            aria-expanded={showAllHistory}
          >
            {showAllHistory ? 'Show less' : `Show all (${history.length})`}
            <svg viewBox="0 0 24 24" aria-hidden="true" className={showAllHistory ? 'up' : ''}>
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>
        )}
      </div>
      {history.length === 0 ? (
        <p className="empty-note">
          No sessions yet. Finish a training session and it will show up here.
        </p>
      ) : (
        <ul className="history-list">
          {(showAllHistory ? history : history.slice(0, HISTORY_PREVIEW)).map((item, index) => (
            <li
              key={item.id}
              className={`history-item glass${index >= HISTORY_PREVIEW ? ' history-extra' : ''}`}
            >
              <div className="history-meta">
                <span className="history-date">{formatDate(item.date)}</span>
                <span className="history-values">
                  <b>{item.length.toFixed(1)}s</b>
                  <i>·</i>
                  <b>±{item.fluctuate.toFixed(2)}</b> kPa
                </span>
              </div>
              <CurveThumb curve={item.curve} id={item.id} />
            </li>
          ))}
        </ul>
      )}

      <h2 className="section-title">Courses</h2>
      <div className="courses-grid">
        {COURSES.map(course => (
          <article key={course.title} className={`course-card ${course.size}`}>
            <BlurArt variant={course.art} />
            <strong>{course.title}</strong>
            <span>{course.note}</span>
          </article>
        ))}
      </div>

    </section>
  )
}
