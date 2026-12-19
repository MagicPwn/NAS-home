import { useEffect, useState } from 'react'
import { Activity, Radio, Clock3, TriangleAlert, Link } from 'lucide-react'
import { filters, filterLabels, type Filter, type Entry } from './model'

function LocalTime() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const tick = () => setNow(new Date())
    const timer = setInterval(tick, 1000 * 5)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [])
  return (
    <div className="clock">
      <time>
        {now.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}
      </time>
      <div>{now.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })}</div>
    </div>
  )
}
export function Overview({
  items,
  filter,
  setFilter,
  small,
  external,
}: {
  items: Entry[]
  filter: Filter
  setFilter: (key: Filter) => void
  small: boolean
  external: boolean
}) {
  const stats: [Filter, typeof Activity][] = [
    external ? ['all', Link] : ['running', Activity],
    ['responsive', Radio],
    ['pending', Clock3],
    ['error', TriangleAlert],
  ]
  return (
    <section className={small ? 'panorama minimal' : 'panorama'} aria-label="当前分类概览">
      {!small && <LocalTime />}
      <div className="stats">
        {stats.map(([key, Icon]) => {
          const count = items.filter(filters[key]).length
          return (
            <button
              key={key}
              aria-pressed={key !== 'all' && key === filter}
              className={count ? key : ''}
              onClick={() => setFilter(key === filter ? 'all' : key)}
            >
              <span>
                <Icon />
                {key === 'all' ? '全部链接' : key === 'responsive' ? '已响应' : filterLabels[key]}
              </span>
              <strong>{count}</strong>
            </button>
          )
        })}
      </div>
    </section>
  )
}
