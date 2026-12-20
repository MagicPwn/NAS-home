import { useState, useEffect, useCallback, useRef } from 'react'
import {
  type Service,
  type CustomTab,
  type Settings,
  type Status,
  normalizeService,
  normalizeTab,
  normalizeSettings,
} from './model'

export async function request<T = void>(
  url: string,
  method = 'GET',
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch('/api/v1/' + url, {
    method,
    signal: signal ?? AbortSignal.timeout(25000),
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    const data = await response.json().catch(() => null)
    throw new Error(data?.error || '请求失败 (' + response.status + ')')
  }
  return response.status === 204 ? (undefined as T) : response.json()
}
export function useDashboard(includeHidden: boolean) {
  const [services, setServices] = useState<Service[]>([])
  const [status, setStatus] = useState<Status | null>(null)
  const [customTabs, setTabs] = useState<CustomTab[]>([])
  const [settings, setSettings] = useState<Settings>({ mockIps: {} })
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const active = useRef<AbortController | null>(null)
  const load = useCallback(
    async (background = false) => {
      if (background && active.current) return
      active.current?.abort()
      const controller = new AbortController()
      active.current = controller
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])
      try {
        const [list, current, navigation] = await Promise.all([
          request<{ services: Service[] | null }>(
            'services?include_hidden=' + includeHidden,
            'GET',
            undefined,
            signal,
          ),
          request<Status>('status', 'GET', undefined, signal),
          request<{ settings: Settings; customTabs: CustomTab[] }>(
            'navigation',
            'GET',
            undefined,
            signal,
          ),
        ])
        if (controller.signal.aborted) return
        setServices((list.services ?? []).map(normalizeService))
        setStatus(current)
        setSettings(normalizeSettings(navigation.settings))
        setTabs((navigation.customTabs ?? []).map(normalizeTab))
        setError('')
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : '读取失败')
      } finally {
        if (active.current === controller) {
          setLoading(false)
          active.current = null
        }
      }
    },
    [includeHidden],
  )
  useEffect(() => {
    void load()
    function poll() {
      if (!document.hidden) void load(true)
    }
    const timer = setInterval(poll, 10000)
    document.addEventListener('visibilitychange', poll)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', poll)
      active.current?.abort()
      active.current = null
    }
  }, [load])
  return { services, status, customTabs, settings, error, loading, load }
}

export function usePreference<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const data = JSON.parse(localStorage.getItem('nas-home:' + key) ?? 'null')
      if (Array.isArray(initial))
        return Array.isArray(data) && data.every((s) => typeof s === 'string') ? data : initial
      return typeof data === typeof initial ? data : initial
    } catch {
      return initial
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem('nas-home:' + key, JSON.stringify(value))
    } catch {
      /* In-memory preferences still work in private mode. */
    }
  }, [key, value])
  return [value, setValue] as const
}
