import { Navigation } from './Navigation'
import { Overview } from './Overview'
import { ServiceGrid } from './Layout'
import { useEffect, useState, useRef } from 'react'
import {
  Server,
  Network,
  Filter as FilterIcon,
  RefreshCw,
  Plus,
  Search,
  SlidersHorizontal,
  ArrowUpDown,
  Sun,
  Moon,
  Monitor,
  PanelTop,
  TriangleAlert,
  LayoutGrid,
  List,
  X,
} from 'lucide-react'
import {
  type CustomLink,
  type CustomTab,
  type Entry,
  type Filter,
  entryId,
  entryTab,
  entryLinks,
  filterLabels,
  filters,
  matches,
  encoded,
  typeLabels,
} from './model'
import { useDashboard, usePreference, request } from './useDashboard'
import { Card } from './Card'
import { SettingsPanel, TabManager, CustomLinkEditor, ServiceDetails } from './Editors'

export default function App() {
  const [includeHidden, setHidden] = useState(false)
  const { services, status, customTabs, settings, error, loading, load } = useDashboard(includeHidden)
  const [tab, setTab] = useState('frontend')
  const [panel, setPanel] = useState('')
  const [selected, setSelected] = useState('')
  const [editing, setEditing] = useState<CustomLink | null | undefined>()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [group, setGroup] = useState('')
  const [project, setProject] = useState('')
  const [menu, setMenu] = useState(false)
  const [showFilters, setShowFilters] = useState(false)
  const [arrange, setArrange] = useState(false)
  const [theme, setTheme] = usePreference('theme', 'auto')
  const [minimal, setMinimal] = usePreference('minimal', false)
  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])
  const [favorites, setFavorites] = usePreference<string[]>('favorites', [])
  const [compact, setCompact] = usePreference('compact', false)
  const [collapsed, setCollapsed] = usePreference<string[]>('collapsed', [])
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [newName, setNewName] = useState('')
  const [tabDraft, setTabDraft] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const custom = customTabs.find((t) => t.id === tab)
  const service = services.find((s) => s.serviceKey === selected)
  const visible = services.filter((s) => includeHidden || !s.hidden)
  const all: Entry[] = [...visible, ...customTabs.flatMap((t) => t.links)]
  const stars = new Set(favorites)
  const saved = all.filter((e) => stars.has(entryId(e)))
  const problems = all.filter(filters.error)
  const shortcuts = [
    { id: 'saved', name: '我的收藏', count: saved.length },
    { id: 'issues', name: '异常中心', count: problems.length },
  ]
  const builtins = Object.entries(typeLabels).map(([id, name]) => ({
    id,
    name,
    count: visible.filter((s) => s.serviceType === id).length,
  }))
  const categories = [
    { name: '服务', entries: builtins },
    { name: '快捷访问', entries: shortcuts },
    {
      name: '自定义',
      entries: customTabs.map((t) => ({ id: t.id, name: t.name, count: t.links.length })),
    },
  ]
  const tabs = categories.flatMap((category) => category.entries)
  const active = tabs.find((t) => t.id === tab)
  function reset() {
    setGroup('')
    setProject('')
    setQuery('')
    setFilter('all')
    setArrange(false)
  }
  function switchTab(id: string) {
    setMenu(false)
    setTab(id)
    setShowFilters(false)
    if (panel !== 'tabs') setPanel('')
    reset()
  }
  useEffect(() => {
    if (!loading && !active && !busy) switchTab('frontend')
  }, [loading, active?.id, busy])
  useEffect(() => setTabDraft(custom?.name ?? ''), [custom?.id, custom?.name])
  useEffect(() => {
    if (!message) return
    const id = setTimeout(() => setMessage(''), 3500)
    return () => clearTimeout(id)
  }, [message])
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.isComposing || event.altKey || document.querySelector('dialog[open]')) return
      if (event.ctrlKey || event.metaKey) {
        if (event.key.toLowerCase() === 'k') {
          event.preventDefault()
          search.current?.focus()
          search.current?.select()
        }
        return
      }
      if (event.key === 'Escape' && event.target === search.current) {
        updateQuery('')
        search.current?.blur()
      }
      if (
        event.key === '/' &&
        !(event.target as HTMLElement)?.closest('input,textarea,select,[contenteditable]')
      ) {
        event.preventDefault()
        search.current?.focus()
        search.current?.select()
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])
  async function change(task: () => Promise<unknown>, notice: string) {
    if (busy) return
    setBusy(true)
    try {
      await task()
      await load()
      setMessage(notice)
    } catch (err) {
      setMessage(err instanceof Error ? err.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }
  const searching = Boolean(query.trim())
  const aggregate = tab === 'saved' || tab === 'issues'
  const cross = searching || aggregate
  const items: Entry[] = searching
    ? all.filter((e) => matches(e, query))
    : tab === 'saved'
      ? saved
      : tab === 'issues'
        ? problems
        : (custom?.links ?? visible.filter((s) => s.serviceType === tab))
  const groupOf = (e: Entry) =>
    cross ? entryTab(e) : 'serviceKey' in e ? e.group || '未分组' : '全部链接'
  const groups = Array.from(new Set(items.map(groupOf)))
  const projects = Array.from(
    new Set(items.flatMap((e) => ('composeProject' in e && e.composeProject ? [e.composeProject] : []))),
  ).sort()

  const filtered = items.filter(
    (e) =>
      (!group || groupOf(e) === group) &&
      (!project || ('composeProject' in e && e.composeProject === project)) &&
      filters[filter](e),
  )
  const sections = new Map<string, Entry[]>()
  for (const e of filtered) {
    const name = groupOf(e)
    if (!sections.has(name)) sections.set(name, [])
    sections.get(name)!.push(e)
  }
  const narrowing = Boolean(searching || group || project || filter !== 'all')
  const singleSection = !cross && sections.size === 1 && (sections.has('未分组') || Boolean(custom))
  function updateQuery(value: string) {
    setQuery(value)
    setFilter('all')
    setGroup('')
    setProject('')
    setArrange(false)
    setPanel('')
    setShowFilters(false)
  }
  function launch() {
    if (!searching || filtered.length !== 1) return
    const e = filtered[0],
      url = entryLinks(e)[0]?.url
    if (url) window.open(url, '_blank', 'noopener,noreferrer')
    else if ('serviceKey' in e) setSelected(e.serviceKey)
  }
  const toggle = (values: string[], id: string) =>
    values.includes(id) ? values.filter((v) => v !== id) : [...values, id]
  const mock = cross ? '' : settings.mockIps[tab] || ''

  return (
    <main className="shell">
      <Navigation
        categories={categories}
        tab={tab}
        searching={searching}
        menu={menu}
        setMenu={setMenu}
        switchTab={switchTab}
        managing={panel === 'tabs'}
        status={status}
        onManage={() => {
          reset()
          setMenu(false)
          setPanel(panel === 'tabs' ? '' : 'tabs')
        }}
      />
      <div className="workspace">
        <header className="topbar">
          <div className="search">
            <Search />
            <input
              ref={search}
              aria-label="搜索"
              placeholder="搜索全部服务、链接和端口"
              value={query}
              onFocus={() => setMenu(false)}
              onChange={(e) => updateQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  launch()
                }
              }}
            />
            {query ? (
              <button
                aria-label="清空搜索"
                onClick={() => {
                  updateQuery('')
                  search.current?.focus()
                }}
              >
                <X />
              </button>
            ) : (
              <kbd>/</kbd>
            )}
          </div>
          <div className="actions">
            {mock && (
              <button className="host" title={'跳转至 ' + mock} onClick={() => setPanel('settings')}>
                <Network />
                <span>{mock}</span>
              </button>
            )}
            <button
              title="刷新"
              aria-label="刷新"
              disabled={busy}
              onClick={() => change(() => request('reconcile', 'POST'), '服务已刷新')}
            >
              <RefreshCw />
            </button>
            <button
              title="切换主题"
              aria-label={
                '主题 · ' + (theme === 'auto' ? '跟随系统' : theme === 'light' ? '浅色' : '深色')
              }
              onClick={() => {
                const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches
                const cycle = systemDark ? ['auto', 'light', 'dark'] : ['auto', 'dark', 'light']
                const next = cycle[(cycle.indexOf(theme) + 1) % cycle.length]
                setTheme(next)
                setMessage(next === 'auto' ? '跟随系统' : next === 'light' ? '浅色模式' : '深色模式')
              }}
            >
              {theme === 'auto' ? <Monitor /> : theme === 'light' ? <Sun /> : <Moon />}
            </button>
            <button
              aria-label="设置"
              title="设置"
              aria-expanded={panel === 'settings'}
              onClick={() => setPanel(panel === 'settings' ? '' : 'settings')}
            >
              <SlidersHorizontal />
              <span>设置</span>
            </button>
          </div>
        </header>
        {(error || status?.stale) && (
          <div className="alert" role="alert">
            <TriangleAlert />
            {error
              ? '读取失败 · ' + error
              : '数据可能已过期 · ' + (status?.docker.lastError || '等待 Docker 恢复')}
            {status && '，已保留上次快照'}
          </div>
        )}
        {panel === 'settings' && (
          <div className="preferences">
            <button aria-pressed={minimal} onClick={() => setMinimal(!minimal)}>
              <PanelTop />
              精简概览
            </button>
            <span>布局偏好只保存在当前浏览器</span>
          </div>
        )}
        <fieldset disabled={busy}>
          {panel === 'settings' && !cross && (
            <SettingsPanel
              tabId={tab}
              tabName={active?.name || ''}
              mockIp={mock}
              onSave={async (tabId, value) =>
                change(async () => {
                  await request('settings', 'PATCH', { tabId, mockIp: value.trim() })
                  setPanel('')
                }, '跳转 IP 已保存')
              }
            />
          )}
          {panel === 'tabs' && (
            <TabManager
              currentTab={custom}
              draft={tabDraft}
              setDraft={setTabDraft}
              newTabName={newName}
              setNewTabName={setNewName}
              onCreate={() => {
                if (!newName.trim()) return setMessage('请输入 Tab 名称')
                void change(async () => {
                  const created = await request<CustomTab>('custom-tabs', 'POST', {
                    name: newName.trim(),
                  })
                  setNewName('')
                  switchTab(created.id)
                }, 'Tab 已创建')
              }}
              onRename={() =>
                custom &&
                change(
                  () =>
                    request('custom-tabs/' + encoded(tab), 'PATCH', {
                      name: tabDraft.trim(),
                      sortOrder: custom.sortOrder,
                    }),
                  '名称已保存',
                )
              }
              onDelete={() =>
                custom &&
                confirm('删除「' + custom.name + '」及其中的链接？') &&
                change(async () => {
                  await request('custom-tabs/' + encoded(tab), 'DELETE')
                  switchTab('frontend')
                }, 'Tab 已删除')
              }
            />
          )}
        </fieldset>

        <Overview
          items={items}
          filter={filter}
          setFilter={(key) => {
            setFilter(key)
            setArrange(false)
          }}
          small={minimal || searching}
          external={!cross && Boolean(custom)}
        />
        <section className="toolbar">
          <h2>
            {searching ? '搜索结果' : active?.name}
            <b>{items.length}</b>
          </h2>
          {!cross && custom && (
            <button aria-label="添加链接" className="primary" onClick={() => setEditing(null)}>
              <Plus />
              <span>添加链接</span>
            </button>
          )}
          {!narrowing && items.length > 1 && (
            <button
              aria-pressed={arrange}
              aria-label={arrange ? '完成排序' : '调整顺序'}
              title="调整顺序"
              onClick={() => {
                setArrange(!arrange)
                setShowFilters(false)
              }}
            >
              <ArrowUpDown />
              <span>{arrange ? '完成' : '排序'}</span>
            </button>
          )}
          <button
            aria-label="筛选"
            title="筛选"
            aria-expanded={showFilters}
            onClick={() => {
              setShowFilters(!showFilters)
              setArrange(false)
            }}
          >
            <FilterIcon />
            <span>筛选</span>
          </button>
          <div className="views">
            <button
              aria-pressed={!compact}
              title="卡片视图"
              aria-label="卡片视图"
              onClick={() => setCompact(false)}
            >
              <LayoutGrid />
            </button>
            <button
              aria-pressed={compact}
              title="列表视图"
              aria-label="列表视图"
              onClick={() => setCompact(true)}
            >
              <List />
            </button>
          </div>
        </section>
        {arrange && <div className="summary">拖动卡片或使用箭头在组内排序，自动保存在当前浏览器。</div>}
        {showFilters && (
          <div className="filters">
            {mock && <small>跳转至 {mock}</small>}{' '}
            {!custom && !cross && (
              <select aria-label="筛选分组" value={group} onChange={(e) => setGroup(e.target.value)}>
                <option value="">全部分组</option>
                {groups.map((g) => (
                  <option key={g}>{g}</option>
                ))}
              </select>
            )}
            {!custom && !cross && (projects.length > 0 || project) && (
              <select
                aria-label="Compose 项目"
                value={project}
                onChange={(e) => setProject(e.target.value)}
              >
                <option value="">全部项目</option>
                {projects.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            )}
            <select
              aria-label="筛选状态"
              value={filter}
              onChange={(e) => setFilter(e.target.value as Filter)}
            >
              {Object.entries(filterLabels)
                .filter(
                  ([k]) => cross || !custom || ['all', 'responsive', 'error', 'pending'].includes(k),
                )
                .map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
            </select>
            {(!custom || cross) && (
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={includeHidden}
                  disabled={busy}
                  onChange={(e) => setHidden(e.target.checked)}
                />
                显示已隐藏
              </label>
            )}
          </div>
        )}
        {narrowing && (
          <div className="summary">
            <span role="status">匹配 {filtered.length} 项</span>
            {searching && filtered.length === 1 && <small>按 Enter 打开</small>}
            <button onClick={reset}>
              清除筛选 <X />
            </button>
          </div>
        )}
        {!filtered.length && (
          <section className="empty">
            <Server />
            <h2>
              {loading
                ? '正在读取服务…'
                : error && !status
                  ? '暂时无法读取数据'
                  : narrowing
                    ? '没有匹配的结果'
                    : tab === 'saved'
                      ? '还没有收藏'
                      : tab === 'issues'
                        ? '暂无异常'
                        : custom
                          ? '这个 Tab 还没有链接'
                          : '暂无' + active?.name}
            </h2>
            <p>
              {narrowing
                ? '请调整搜索或筛选条件'
                : tab === 'saved'
                  ? '点击服务右上角的星标，跨分类集中收藏。'
                  : custom
                    ? '添加一个 URL 即可自动探测标题和状态。'
                    : error
                      ? '请检查网络连接或稍后刷新。'
                      : ''}
            </p>
          </section>
        )}
        {[...sections].map(([name, entries]) => {
          const id = JSON.stringify([searching ? 'search' : tab, name])
          const open = singleSection || arrange || narrowing || !collapsed.includes(id)
          return (
            <section className="section" key={id}>
              {!singleSection && (
                <h2>
                  <button
                    aria-expanded={open}
                    disabled={narrowing || arrange}
                    onClick={() => setCollapsed(toggle(collapsed, id))}
                  >
                    {!narrowing && <span className="chevron" />}
                    {cross ? tabs.find((t) => t.id === name)?.name : name}
                    <b>{entries.length}</b>
                  </button>
                </h2>
              )}
              {open && (
                <ServiceGrid key={id} items={entries} scope={id} arrange={arrange} compact={compact}>
                  {(e) => {
                    const key = entryId(e)
                    return (
                      <Card
                        key={key}
                        entry={e}
                        starred={stars.has(key)}
                        toggle={() => setFavorites(toggle(favorites, key))}
                        notify={setMessage}
                        busy={busy}
                        diagnostics={tab === 'issues' && !searching}
                        edit={() => ('serviceKey' in e ? setSelected(e.serviceKey) : setEditing(e))}
                        probe={() =>
                          change(
                            () =>
                              request(
                                ('id' in e
                                  ? 'custom-links/' + encoded(e.id)
                                  : 'services/' + encoded(e.serviceKey)) + '/probe',
                                'POST',
                              ),
                            '探测已完成',
                          )
                        }
                        remove={() =>
                          'id' in e &&
                          confirm('删除链接「' + e.name + '」？') &&
                          change(() => request('custom-links/' + encoded(e.id), 'DELETE'), '链接已删除')
                        }
                      />
                    )
                  }}
                </ServiceGrid>
              )}
            </section>
          )
        })}
      </div>
      {service && <ServiceDetails service={service} onClose={() => setSelected('')} reload={load} />}
      {editing !== undefined && (
        <CustomLinkEditor
          link={editing}
          tabId={editing?.tabId ?? tab}
          onClose={() => setEditing(undefined)}
          onSaved={async () => {
            setEditing(undefined)
            await load()
            setMessage('链接已保存')
          }}
        />
      )}
      {message && (
        <div className="toast" role="status">
          {message}
        </div>
      )}
    </main>
  )
}
