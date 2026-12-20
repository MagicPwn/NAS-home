import { useState, useEffect, type ReactNode } from 'react'
import {
  Server,
  Globe,
  Star,
  Copy,
  ArrowUpRight,
  Pencil,
  RefreshCw,
  Trash2,
  Ellipsis,
  Film,
  Notebook,
  Camera,
  HardDrive,
  Database,
  Folder,
  Music,
  Shield,
} from 'lucide-react'
import { type Entry, entryLinks, entryIssue, titleOf, reachLabels, sourceLabels } from './model'
const icons = new Map(
  Object.entries({
    film: Film,
    notes: Notebook,
    camera: Camera,
    disk: HardDrive,
    database: Database,
    folder: Folder,
    music: Music,
    shield: Shield,
    globe: Globe,
    server: Server,
    '📓': Notebook,
    '📸': Camera,
    '💾': HardDrive,
    '🌐': Globe,
  }),
)
function faviconURL(rawURL?: string) {
  if (!rawURL) return ''
  try {
    const parsed = new URL(rawURL)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
    return `${parsed.origin}/favicon.ico`
  } catch {
    return ''
  }
}
function WebIcon({ url, iconUrl, fallback }: { url?: string; iconUrl?: string; fallback: ReactNode }) {
  const fallbackURL = faviconURL(url)
  const [src, setSrc] = useState(iconUrl || fallbackURL)
  useEffect(() => setSrc(iconUrl || fallbackURL), [iconUrl, fallbackURL])
  if (!src) return fallback
  return (
    <img
      className="web-icon"
      src={src}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setSrc(src === iconUrl && src !== fallbackURL ? fallbackURL : '')}
    />
  )
}
interface Props {
  entry: Entry
  starred: boolean
  busy: boolean
  diagnostics: boolean
  toggle: () => void
  edit: () => void
  probe: () => void
  remove: () => void
  notify: (message: string) => void
}
export function Card({ entry, starred, toggle, edit, probe, remove, notify, busy, diagnostics }: Props) {
  const title = titleOf(entry)
  const Icon = icons.get(entry.icon)
  const docker = 'serviceKey' in entry
  const links = entryLinks(entry)
  const issue = entryIssue(entry)
  const source = docker ? sourceLabels[entry.linkSource || ''] : '外部链接'
  const health =
    issue ||
    (docker && entry.paused
      ? '已暂停'
      : docker && !entry.running
        ? '已停止'
        : docker && ['label', 'manual'].includes(entry.linkSource || '')
          ? source
          : reachLabels[entry.reachability] || '待确认')
  const subtitle = docker
    ? entry.description || entry.containerName
    : entry.description || (entry.pageTitle !== title && entry.pageTitle) || '外部链接'
  const hue = Array.from(title).reduce((v, c) => (v * 31 + c.charCodeAt(0)) % 360, 200)
  const at = entry.lastProbeAt ? new Date(entry.lastProbeAt) : null
  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url)
      notify('链接已复制')
    } catch {
      window.prompt('复制链接', url)
    }
  }
  const fallback = <strong>{Array.from(title)[0]?.toUpperCase()}</strong>
  return (
    <article className="card">
      <div className="card-head">
        <div
          className="icon"
          style={{ background: 'hsl(' + hue + ' 70% 91%)', color: 'hsl(' + hue + ' 54% 34%)' }}
        >
          {Icon ? (
            <Icon />
          ) : (
            entry.icon || <WebIcon url={links[0]?.url} iconUrl={entry.iconUrl} fallback={fallback} />
          )}
        </div>
        <div className="title">
          <h3 title={title}>
            {links.length ? (
              <a
                title={title + ' · ' + links[0].url}
                href={links[0].url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {title}
              </a>
            ) : (
              <button onClick={edit}>{title}</button>
            )}
          </h3>
          <small title={subtitle}>{subtitle}</small>
        </div>
        <button
          className="star"
          aria-label={starred ? '取消收藏' : '收藏服务'}
          title={starred ? '取消收藏' : '收藏服务'}
          aria-pressed={starred}
          onClick={toggle}
        >
          <Star fill={starred ? 'currentColor' : 'none'} />
        </button>
      </div>
      <div
        className="health"
        title={[source, entry.lastProbeStatus, at?.toLocaleString(), entry.lastError]
          .filter(Boolean)
          .join(' · ')}
      >
        <span
          className={issue ? 'bad' : health === '可访问' || health === '需要登录' ? 'good' : 'neutral'}
        >
          {health}
        </span>
        {docker && entry.hidden && <span>已隐藏</span>}

        {!docker && entry.lastProbeStatus && health !== entry.lastProbeStatus && (
          <small>{entry.lastProbeStatus}</small>
        )}
        {docker && source && source !== health && <small>{source}</small>}
        {at && <time>{at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>}
      </div>
      {diagnostics && docker && (
        <div className="diagnostic">
          {entry.links
            .filter((l) => l.hostPort && ['unconfirmed', 'responding-error'].includes(l.reachability))
            .map((l) => (
              <small key={l.url}>
                :{l.hostPort} {l.reachability === 'unconfirmed' ? '未响应' : 'HTTP 异常'}
              </small>
            ))}
          {entry.links.some(
            (l) =>
              l.source === 'published-port' && l.url && !l.localOnly && l.reachability !== 'not-checked',
          ) && (
            <button disabled={busy} onClick={probe}>
              <RefreshCw />
              重新探测
            </button>
          )}
        </div>
      )}
      <footer>
        <div className="links">
          {links.map((l) => {
            let u: URL | undefined
            try {
              u = new URL(l.url)
            } catch {
              /* Show the original value for a legacy address. */
            }
            const label =
              l.source === 'published-port' && u?.port
                ? ':' + u.port
                : u
                  ? u.host + (u.pathname === '/' ? '' : u.pathname)
                  : l.url
            return (
              <div className="link" key={l.url}>
                <a
                  href={l.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={
                    l.url +
                    ' · ' +
                    (sourceLabels[l.source] || '外部链接') +
                    ' · ' +
                    reachLabels[l.reachability]
                  }
                >
                  <span>{label}</span>
                  <ArrowUpRight />
                </a>
                <button aria-label="复制链接" title="复制链接" onClick={() => copy(l.url)}>
                  <Copy />
                </button>
              </div>
            )
          })}
        </div>
        {docker ? (
          <button onClick={edit} aria-label="查看详情" title="查看详情">
            <Ellipsis />
          </button>
        ) : (
          <>
            <button disabled={busy} onClick={probe} aria-label="重新探测" title="重新探测">
              <RefreshCw />
            </button>
            <button onClick={edit} aria-label="编辑" title="编辑">
              <Pencil />
            </button>
            <button disabled={busy} onClick={remove} className="danger" title="删除" aria-label="删除">
              <Trash2 />
            </button>
          </>
        )}
      </footer>
    </article>
  )
}
