import { useEffect, useState, useRef, type ReactNode } from 'react'
import { RefreshCw, X, Pencil, Plus, Trash2 } from 'lucide-react'
import {
  type Service,
  type CustomLink,
  type CustomTab,
  typeLabels,
  encoded,
  sourceLabels,
  reachLabels,
  titleOf,
} from './model'
import { request } from './useDashboard'

function Drawer({
  onClose,
  children,
  title,
}: {
  onClose: () => void
  children: ReactNode
  title: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog ref={ref} aria-label={title} onCancel={onClose}>
      <div className="drawer-head">
        <h2>{title}</h2>
        <button aria-label="关闭" onClick={onClose}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  )
}
export function SettingsPanel({
  tabId,
  tabName,
  mockIp,
  onSave,
}: {
  tabId: string
  tabName: string
  mockIp: string
  onSave: (tabId: string, value: string) => Promise<void>
}) {
  const [value, setValue] = useState(mockIp)
  useEffect(() => setValue(mockIp), [tabId, mockIp])
  return (
    <section className="management-panel settings-panel">
      <div>
        <strong>{tabName} · 跳转 IP</strong>
        <p>只作用于当前 Tab。填写 localhost 时替换链接但跳过服务可达性探测；留空恢复原始域名。</p>
      </div>
      <div className="inline-form">
        <input
          aria-label="跳转 IP"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="例如 192.168.1.11 或 localhost"
        />
        <button className="primary" onClick={() => void onSave(tabId, value)}>
          保存
        </button>
      </div>
    </section>
  )
}
export function TabManager({
  newTabName,
  setNewTabName,
  onCreate,
  currentTab,
  draft,
  setDraft,
  onRename,
  onDelete,
}: {
  newTabName: string
  setNewTabName: (value: string) => void
  onCreate: () => void
  currentTab?: CustomTab
  draft: string
  setDraft: (value: string) => void
  onRename: () => void
  onDelete: () => void
}) {
  return (
    <section className="management-panel tab-manager">
      <div>
        <strong>新增自定义 Tab</strong>
        <div className="inline-form">
          <input
            aria-label="新增 Tab 名称"
            value={newTabName}
            onChange={(e) => setNewTabName(e.target.value)}
            placeholder="例如 常用外部服务"
          />
          <button className="primary" onClick={onCreate}>
            <Plus size={15} />
            创建
          </button>
        </div>
      </div>
      {currentTab ? (
        <div>
          <strong>维护当前 Tab</strong>
          <div className="inline-form">
            <input aria-label="当前 Tab 名称" value={draft} onChange={(e) => setDraft(e.target.value)} />
            <button className="secondary" onClick={onRename}>
              <Pencil size={14} />
              重命名
            </button>
            <button className="danger" onClick={onDelete}>
              <Trash2 size={14} />
              删除
            </button>
          </div>
        </div>
      ) : (
        <p className="muted">切换到自定义 Tab 后可重命名或删除。</p>
      )}
    </section>
  )
}

function useSave() {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  async function save(action: () => Promise<void>, notice: string) {
    setBusy(true)
    setMessage('处理中…')
    try {
      await action()
      setMessage(notice)
    } catch (err) {
      setMessage(err instanceof Error ? err.message : '保存失败，请检查网络')
    } finally {
      setBusy(false)
    }
  }
  return { busy, message, save }
}
export function CustomLinkEditor({
  link,
  tabId,
  onClose,
  onSaved,
}: {
  link: CustomLink | null
  tabId: string
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const { busy, message, save } = useSave()
  return (
    <Drawer title={link ? '编辑自定义链接' : '添加自定义链接'} onClose={onClose}>
      <p>只填 URL 即可自动探测页面标题和可达性。</p>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          const data = new FormData(event.currentTarget)
          void save(async () => {
            const endpoint = link
              ? 'custom-links/' + encoded(link.id)
              : 'custom-tabs/' + encoded(tabId) + '/links'
            await request(endpoint, link ? 'PATCH' : 'POST', {
              ...Object.fromEntries(data),
              tabId,
              sortOrder: Number(data.get('sortOrder')),
            })
            await onSaved()
          }, '保存成功')
        }}
      >
        <fieldset disabled={busy} className="override-grid">
          <label className="wide">
            URL（必填）
            <input
              required
              type="url"
              name="url"
              defaultValue={link?.originalUrl ?? link?.url}
              placeholder="https://example.com"
            />
          </label>
          <label>
            名称
            <input name="name" defaultValue={link?.name} placeholder="留空使用页面标题" />
          </label>
          <label>
            图标
            <input name="icon" defaultValue={link?.icon} placeholder="如 film 或 emoji" />
          </label>
          <label className="wide">
            描述
            <input name="description" defaultValue={link?.description} />
          </label>
          <label>
            排序
            <input type="number" name="sortOrder" defaultValue={link?.sortOrder ?? 0} />
          </label>
          <div className="wide actions">
            <button className="primary">保存并探测</button>
            <button type="button" onClick={onClose}>
              取消
            </button>
          </div>
        </fieldset>
        <p role="status">{message}</p>
      </form>
    </Drawer>
  )
}

function draftFor(s: Service) {
  return {
    name: s.name,
    group: s.group,
    description: s.description,
    icon: s.icon,
    sortOrder: s.order,
    serviceType: s.serviceType,
    hidden: s.hidden,
    url: s.linkSource === 'manual' ? s.primaryUrl || '' : '',
  }
}
export function ServiceDetails({
  service: s,
  onClose,
  reload,
}: {
  service: Service
  onClose: () => void
  reload: () => Promise<void>
}) {
  const [original] = useState(() => draftFor(s))
  const [draft, setDraft] = useState(original)
  const endpoint = 'services/' + encoded(s.serviceKey)
  const { busy, message, save } = useSave()
  const changes = Object.fromEntries(
    Object.entries(draft).filter(([key, value]) => value !== original[key as keyof typeof original]),
  )
  return (
    <Drawer title={titleOf(s)} onClose={onClose}>
      <dl>
        {[
          ['显示名', s.name],
          ['稳定 Key', s.serviceKey],
          ['容器', s.containerName],
          ['镜像', s.image],
          ['Compose 项目', s.composeProject],
          ['Compose 服务', s.composeService],
          ['状态', s.containerState],
          ['分组', s.group],
          ['分类', typeLabels[s.serviceType]],
          ['主入口', s.primaryUrl || reachLabels[s.reachability]],
          ['来源', sourceLabels[s.linkSource || '']],
          ['最近错误', s.lastError],
        ].map(
          ([label, value]) =>
            value && (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ),
        )}
      </dl>
      <h3>端口与入口</h3>
      {s.publishedPorts.length ? (
        s.publishedPorts.map((p, i) => (
          <p key={i}>
            <code>
              {p.hostIp || '0.0.0.0'}:{p.hostPort} → {p.containerPort}/{p.protocol}
            </code>
          </p>
        ))
      ) : (
        <p>未发布端口</p>
      )}
      {s.links.map((l, i) => (
        <p key={i}>
          {sourceLabels[l.source]} · {reachLabels[l.reachability]} {l.url}
        </p>
      ))}
      <h3>最近探测</h3>
      {s.probeHistory?.length ? (
        s.probeHistory
          .slice()
          .reverse()
          .map((p, i) => (
            <p key={i}>
              {new Date(p.at).toLocaleString()} · {p.status || p.error || reachLabels[p.reachability]}
              <br />
              {p.url} {p.title}
            </p>
          ))
      ) : (
        <p>暂无记录</p>
      )}
      {s.links.some(
        (l) =>
          l.source === 'published-port' && l.url && !l.localOnly && l.reachability !== 'not-checked',
      ) && (
        <button
          disabled={busy}
          onClick={() =>
            save(async () => {
              await request(endpoint + '/probe', 'POST')
              await reload()
            }, '探测已完成')
          }
        >
          <RefreshCw />
          重新探测
        </button>
      )}
      <h3>手工配置</h3>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void save(async () => {
            await request(endpoint + '/override', 'PATCH', changes)
            await reload()
            onClose()
          }, '已保存')
        }}
      >
        <fieldset className="override-grid" disabled={busy}>
          {(['name', 'group', 'description', 'icon'] as const).map((key, i) => (
            <label key={key}>
              {['名称', '分组', '描述', '图标'][i]}
              <input
                value={draft[key]}
                onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
              />
            </label>
          ))}
          <label>
            服务类型
            <select
              value={draft.serviceType}
              onChange={(e) =>
                setDraft({ ...draft, serviceType: e.target.value as Service['serviceType'] })
              }
            >
              <option value="frontend">前台服务</option>
              <option value="backend">后台服务</option>
            </select>
          </label>
          <label>
            排序
            <input
              type="number"
              value={draft.sortOrder}
              onChange={(e) => setDraft({ ...draft, sortOrder: Number(e.target.value) })}
            />
          </label>
          <label className="wide">
            手工 URL
            <input
              type="url"
              value={draft.url}
              onChange={(e) => setDraft({ ...draft, url: e.target.value })}
              placeholder="留空使用 Docker 标签或自动发现"
            />
          </label>
          <label className="wide toggle">
            <input
              type="checkbox"
              checked={draft.hidden}
              onChange={(e) => setDraft({ ...draft, hidden: e.target.checked })}
            />
            隐藏服务
          </label>
          <div className="actions wide">
            <button className="primary" disabled={!Object.keys(changes).length}>
              保存配置
            </button>
            <button
              type="button"
              onClick={() =>
                confirm('清除所有手工配置并恢复自动发现？') &&
                save(async () => {
                  await request(endpoint + '/override', 'DELETE')
                  await reload()
                  onClose()
                }, '已恢复')
              }
            >
              恢复自动发现
            </button>
          </div>
        </fieldset>
      </form>
      <p role="status">{message}</p>
    </Drawer>
  )
}
