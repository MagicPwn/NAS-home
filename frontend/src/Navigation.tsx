import { Menu, Layers, LayoutGrid, Server, Star, TriangleAlert, Globe, Plus } from 'lucide-react'
import type { Status } from './model'

type Props = {
  categories: { name: string; entries: { id: string; name: string; count: number }[] }[]
  tab: string
  searching: boolean
  menu: boolean
  setMenu: (open: boolean) => void
  switchTab: (id: string) => void
  managing: boolean
  status: Status | null
  onManage: () => void
}
export function Navigation({
  categories,
  tab,
  searching,
  menu,
  setMenu,
  switchTab,
  managing,
  status,
  onManage,
}: Props) {
  const last = status?.lastReconcileAt
  const shortcut = tab === 'frontend' || tab === 'backend' ? 'saved' : tab
  return (
    <aside className="rail">
      <div className="brand">
        <button
          className="menu"
          aria-label="全部分类"
          aria-controls="navigation"
          aria-expanded={menu}
          onClick={() => setMenu(!menu)}
        >
          <Menu />
        </button>
        <span className="mark">
          <Layers />
        </span>
        <h1>NAS Home</h1>
      </div>
      <nav id="navigation" className={menu ? 'expanded' : ''} aria-label="服务分类">
        {categories.map((category) => (
          <div key={category.name} className="nav-block">
            <h2>{category.name}</h2>
            {category.entries.map(({ id, name, count }) => (
              <button
                key={id}
                className={id === 'frontend' || id === 'backend' || id === shortcut ? 'mobile-tab' : ''}
                aria-current={!searching && id === tab ? 'page' : undefined}
                onClick={() => switchTab(id)}
              >
                {id === 'frontend' ? (
                  <LayoutGrid />
                ) : id === 'backend' ? (
                  <Server />
                ) : id === 'saved' ? (
                  <Star />
                ) : id === 'issues' ? (
                  <TriangleAlert />
                ) : (
                  <Globe />
                )}
                <span title={name}>{name}</span>
                <b className={id === 'issues' && count ? 'attention' : ''}>{count}</b>
              </button>
            ))}
          </div>
        ))}
        <button aria-label="自定义 Tab" aria-expanded={managing} onClick={onManage}>
          <Plus />
          <span>管理分类</span>
        </button>
      </nav>
      <div className="connection">
        <span className={status?.docker.available ? 'dot online' : 'dot'} /> Docker{' '}
        {!status ? '连接中' : status.docker.available ? '已连接' : '不可用'}
        <small>
          {last && !last.startsWith('0001')
            ? '同步于 ' + new Date(last).toLocaleTimeString()
            : '尚未同步'}
        </small>
      </div>
    </aside>
  )
}
