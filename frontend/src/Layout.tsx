import { useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, GripVertical } from 'lucide-react'
import { entryId, type Entry } from './model'
import { usePreference } from './useDashboard'

// Namespaced by view and group so moving a shortcut never reorders the Docker tab.
export function ServiceGrid({
  items,
  scope,
  arrange,
  compact,
  children,
}: {
  items: Entry[]
  scope: string
  arrange: boolean
  compact: boolean
  children: (item: Entry) => ReactNode
}) {
  const [order, setOrder] = usePreference<string[]>('order:' + scope, [])
  const [drag, setDrag] = useState('')
  const ranks = new Map(order.map((id, i) => [id, i]))
  const rank = (e: Entry) => ranks.get(entryId(e)) ?? Infinity
  const sorted = order.length ? [...items].sort((a, b) => rank(a) - rank(b)) : items
  function move(source: string, to: number) {
    const ids = sorted.map(entryId)
    const index = ids.indexOf(source)
    if (index < 0 || index === to || to < 0 || to >= ids.length) return
    ids.splice(index, 1)
    ids.splice(to, 0, source)
    setOrder(ids)
  }
  return (
    <>
      {arrange && order.length > 0 && (
        <button className="reset-order" onClick={() => setOrder([])}>
          恢复默认顺序
        </button>
      )}
      <div className={compact ? 'grid compact' : 'grid'}>
        {sorted.map((item, i) => {
          const id = entryId(item)
          return (
            <div
              className={'slot' + (id === drag ? ' dragging' : '')}
              key={id}
              draggable={arrange}
              onDragStart={(e) => {
                if (!arrange) return
                e.dataTransfer.setData('text/plain', id)
                e.dataTransfer.effectAllowed = 'move'
                setDrag(id)
              }}
              onDragEnd={() => setDrag('')}
              onDragOver={(e) => {
                if (drag) e.preventDefault()
              }}
              onDrop={(e) => {
                if (!drag) return
                e.preventDefault()
                move(drag, i)
                setDrag('')
              }}
            >
              {arrange && (
                <div className="move">
                  <GripVertical />
                  <button aria-label="前移" disabled={!i} onClick={() => move(id, i - 1)}>
                    <ArrowLeft />
                  </button>
                  <button
                    aria-label="后移"
                    disabled={i === items.length - 1}
                    onClick={() => move(id, i + 1)}
                  >
                    <ArrowRight />
                  </button>
                </div>
              )}
              <div className="slot-body" inert={arrange}>
                {children(item)}
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}
