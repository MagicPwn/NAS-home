export type ServiceType = 'frontend' | 'backend'
export type LinkInfo = {
  url: string
  label: string
  source: string
  pageTitle?: string
  iconUrl?: string
  reachability: string
  localOnly: boolean
  hostPort?: number
  containerPort?: number
}
export type ProbeRecord = {
  url: string
  at: string
  status?: string
  title?: string
  reachability: string
  error?: string
}
export type Service = {
  order: number
  serviceKey: string
  name: string
  pageTitle?: string
  iconUrl?: string
  serviceType: ServiceType
  containerName: string
  image: string
  composeProject?: string
  composeService?: string
  containerState: string
  running: boolean
  paused: boolean
  hidden: boolean
  group: string
  description: string
  icon: string
  primaryUrl?: string
  primaryLink?: LinkInfo
  links: LinkInfo[]
  publishedPorts: { hostIp: string; hostPort: number; containerPort: number; protocol: string }[]
  linkSource?: string
  reachability: string
  localOnly: boolean
  stale: boolean
  lastSeenAt: string
  probeHistory?: ProbeRecord[]
  lastProbeAt?: string
  lastProbeStatus?: string
  lastError?: string
}
export type CustomLink = {
  id: string
  tabId: string
  url: string
  originalUrl?: string
  name: string
  description: string
  icon: string
  iconUrl?: string
  pageTitle?: string
  reachability: string
  lastProbeAt?: string
  lastProbeStatus?: string
  lastError?: string
  sortOrder: number
}
export type CustomTab = { id: string; name: string; sortOrder: number; links: CustomLink[] }
export type Settings = { mockIp?: string; mockIps: Record<string, string> }
export type Status = {
  docker: { available: boolean; lastError?: string }
  lastReconcileAt?: string
  stale: boolean
}

export const sourceLabels: Record<string, string> = {
  manual: '手工配置',
  label: 'Docker 标签',
  'published-port': '发布端口',
}
export const reachLabels: Record<string, string> = {
  reachable: '可访问',
  'responding-authenticated': '需要登录',
  'responding-error': 'HTTP 异常',
  unconfirmed: '待确认',
  'not-checked': '不检查（localhost）',
  'local-only': '仅 NAS 本机可访问',
  'not-published': '未发布端口',
  invalid: '链接无效',
}
export const typeLabels: Record<ServiceType, string> = { frontend: '前台服务', backend: '后台服务' }

export function normalizeService(service: Service): Service {
  return {
    ...service,
    serviceType: service.serviceType === 'backend' ? 'backend' : 'frontend',
    links: service.links ?? [],
    publishedPorts: service.publishedPorts ?? [],
    probeHistory: service.probeHistory ?? [],
  }
}
export function normalizeTab(tab: CustomTab): CustomTab {
  return { ...tab, links: tab.links ?? [] }
}
export function normalizeSettings(settings?: Partial<Settings>): Settings {
  return { mockIps: settings?.mockIps ?? (settings?.mockIp ? { frontend: settings.mockIp } : {}) }
}
export function responsive(link: { reachability: string; localOnly?: boolean }) {
  return (
    ['reachable', 'responding-authenticated', 'responding-error'].includes(link.reachability) &&
    !link.localOnly
  )
}
export function openable(link: { reachability: string; localOnly?: boolean }) {
  return responsive(link) || link.reachability === 'not-checked'
}
export function encoded(value: string) {
  return encodeURIComponent(value)
}
export type Entry = Service | CustomLink
export function entryId(entry: Entry) {
  return 'serviceKey' in entry ? 'service:' + entry.serviceKey : 'link:' + entry.id
}
export function titleOf(entry: Entry) {
  if (!('serviceKey' in entry)) return entry.name || entry.pageTitle || entry.url
  const title = entry.pageTitle?.trim()
  if (title && !/^(redirecting|loading|跳转中|加载中)[. …]*$/i.test(title)) return title
  if (entry.name && entry.name !== entry.containerName) return entry.name
  if (
    entry.composeProject &&
    entry.containerName.startsWith(entry.composeProject + '-') &&
    ['app', entry.composeProject.split('-').pop()].includes(entry.composeService)
  )
    return entry.composeProject
  return entry.name || entry.containerName
}
export function serviceLinks(service: Service) {
  if (service.reachability === 'invalid') return []
  const links = service.links
    .filter((l) => l.url && !l.localOnly && (l.source !== 'published-port' || openable(l)))
    .sort((a, b) => (a.hostPort || 0) - (b.hostPort || 0))
  const primary = service.primaryLink
  if (primary?.url && !primary.localOnly && primary.source !== 'published-port')
    return [primary, ...links.filter((l) => l.url !== primary.url)]
  return links
}
export function matches(entry: Entry, query: string) {
  if (!query.trim()) return true
  const fields = [entry.name, entry.pageTitle, entry.description]
  if ('serviceKey' in entry)
    fields.push(
      entry.group,
      entry.image,
      entry.containerName,
      entry.composeProject,
      entry.composeService,
      entry.primaryUrl,
      ...entry.links.map((l) => l.url),
      ...entry.publishedPorts.map((p) => String(p.hostPort)),
    )
  else fields.push(entry.url, entry.originalUrl)
  const text = fields.join(' ').toLowerCase()
  return query
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .every((word) => text.includes(word))
}
export const filters = {
  all: () => true,
  running: (e: Entry) => 'running' in e && e.running && !e.paused,
  stopped: (e: Entry) => 'running' in e && (!e.running || e.paused),
  responsive: (e: Entry) =>
    responsive(e) && !('linkSource' in e && ['label', 'manual'].includes(e.linkSource || '')),
  pending: (e: Entry) => e.reachability === 'unconfirmed',
  error: (e: Entry) => Boolean(entryIssue(e)),
  unavailable: (e: Entry) => 'serviceKey' in e && serviceLinks(e).length === 0,
}
export type Filter = keyof typeof filters
export const filterLabels: Record<Filter, string> = {
  all: '全部状态',
  running: '运行中',
  stopped: '停止或暂停',
  responsive: 'HTTP 已响应',
  pending: '待确认',
  error: '异常',
  unavailable: '无可用入口',
}

export function entryTab(e: Entry) {
  return 'serviceKey' in e ? e.serviceType : e.tabId
}
export function entryLinks(entry: Entry) {
  return 'serviceKey' in entry
    ? serviceLinks(entry)
    : [{ url: entry.url, source: 'custom', reachability: entry.reachability }]
}
export function entryIssue(entry: Entry) {
  if ('stale' in entry && entry.stale) return '快照已过期'
  if (
    'serviceKey' in entry &&
    entry.reachability !== 'responding-error' &&
    entry.links.some((l) => l.reachability === 'responding-error')
  )
    return '部分端口异常'
  if (
    'serviceKey' in entry &&
    entry.lastError &&
    entry.links.some((l) => l.reachability === 'unconfirmed') &&
    serviceLinks(entry).length
  )
    return '部分端口异常'
  if (entry.lastProbeStatus === 'blocked') return '探测受限'
  if (entry.reachability === 'invalid') return '链接无效'
  if (entry.reachability === 'responding-error') return entry.lastProbeStatus || 'HTTP 异常'
  return entry.lastError ? '探测失败' : ''
}
