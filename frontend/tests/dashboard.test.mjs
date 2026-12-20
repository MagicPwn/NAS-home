import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from 'vite'

const url = 'https://nas.test:8443/app?tab=home'
function service(name, extra = {}) {
  return {
    serviceKey: 'home/' + name,
    containerName: name,
    name,
    group: '家庭服务',
    serviceType: 'frontend',
    running: true,
    containerState: 'running',
    icon: 'film',
    image: 'local/media',
    composeProject: 'home',
    order: 24,
    reachability: 'not-published',
    ...extra,
  }
}
const services = [
  service('media', {
    pageTitle: '影音中心',
    description: '电影、音乐与家庭录像',
    primaryUrl: url,
    primaryLink: { source: 'label', url },
    linkSource: 'label',
    reachability: 'reachable',
  }),
  service('notes', {
    pageTitle: 'Notes',
    composeProject: 'work',
    icon: '📓',
    linkSource: 'published-port',
    primaryUrl: 'http://localhost:8888',
    links: [
      {
        url: 'http://localhost:8888',
        source: 'published-port',
        reachability: 'responding-authenticated',
        hostPort: 8888,
      },
    ],
    reachability: 'responding-authenticated',
    lastProbeAt: '2026-03-10T09:20:00Z',
    lastProbeStatus: '401 Unauthorized',
  }),
  service('photos', { icon: '📸', name: '相册', reachability: 'local-only' }),
  service('offline', {
    group: '维护',
    name: '备份',
    icon: '💾',
    running: false,
    containerState: 'exited',
    reachability: 'unconfirmed',
  }),
  service('worker', { serviceType: 'backend' }),
  service('hidden', { hidden: true, group: '维护' }),
]
const link = {
  id: 'item',
  tabId: 'web',
  name: '站点',
  icon: '🌐',
  pageTitle: 'Status',
  url: 'https://example.test/' + 'x'.repeat(300),
  lastProbeStatus: '503 Service Unavailable',
  reachability: 'responding-error',
}

test('dashboard navigation, filtering, persistence and edits', async (t) => {
  const server = await preview({
    configFile: false,
    preview: { host: '127.0.0.1', port: 0 },
    logLevel: 'error',
  })
  t.after(() => server.close())
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 830 }, locale: 'zh-CN' })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  let reads = 0,
    patch,
    stale = false,
    fail = false,
    empty = false
  await page.route('**/api/v1/**', (route) => {
    const req = route.request(),
      u = new URL(req.url())
    if (fail) return route.fulfill({ status: 503 })
    if (req.method() === 'PATCH') {
      patch = req.postDataJSON()
      return route.fulfill({ json: services[1] })
    }
    reads++
    if (u.pathname.endsWith('/services'))
      return route.fulfill({
        json: {
          services: empty
            ? null
            : services.filter((s) => !s.hidden || u.searchParams.get('include_hidden') === 'true'),
        },
      })
    if (u.pathname.endsWith('/status'))
      return route.fulfill({
        json: { docker: { available: !stale }, lastReconcileAt: '2026-03-10T09:20:00Z', stale },
      })
    return route.fulfill({
      json: { settings: {}, customTabs: [{ id: 'web', name: '常用网站', links: [link] }] },
    })
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const cards = page.locator('article')
  const fits = async () =>
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await page.goto(server.resolvedUrls.local[0])
  await page.waitForLoadState('networkidle')
  await cards.first().waitFor()
  assert.equal(await cards.count(), 4)
  assert.equal(await cards.first().locator('h3 a').getAttribute('href'), url)
  assert.equal(await cards.first().locator('h3 a').getAttribute('target'), '_blank')
  await page.getByText('仅 NAS 本机可访问').waitFor()
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (value) => {
          window.copied = value
        },
      },
    }),
  )
  await cards.first().getByRole('button', { name: '复制链接' }).click()
  assert.equal(await page.evaluate(() => window.copied), url)
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => {
      throw new Error('denied')
    }
  })
  let fallback
  page.once('dialog', async (dialog) => {
    fallback = dialog.defaultValue()
    await dialog.dismiss()
  })
  await cards.first().getByRole('button', { name: '复制链接' }).click()
  assert.equal(fallback, url)
  const beforeSearch = reads
  await page.keyboard.press('/')
  await page.keyboard.type('notes 8888')
  await page.getByText('匹配 1 项').waitFor()
  assert.equal(await cards.count(), 1)
  assert.equal(reads, beforeSearch)
  await page.keyboard.press('Escape')
  await button('筛选').click()
  await page.getByLabel('筛选分组').selectOption('维护')
  assert.equal(await cards.count(), 1)
  await button('清除筛选').click()
  await page.getByLabel('Compose 项目').selectOption('work')
  assert.equal(await cards.count(), 1)
  await button('清除筛选').click()
  await page.getByLabel('筛选状态').selectOption('responsive')
  await page.getByText('需要登录').waitFor()
  assert.equal(await cards.count(), 1)
  await button('收藏服务').click()
  await button('查看详情').click()
  assert.equal(await page.getByLabel('手工 URL').inputValue(), '')
  assert.equal(await page.getByLabel('排序').inputValue(), '24')
  await page.getByLabel('分组', { exact: true }).fill('文档')
  await button('保存配置').click()
  await page.locator('dialog').waitFor({ state: 'detached' })
  assert.deepEqual(patch, { group: '文档' })
  await button('清除筛选').click()
  await page.locator('.section h2 button').first().click()
  assert.equal(await cards.count(), 1)
  await button('列表视图').click()
  await page.reload()
  await cards.first().waitFor()
  assert.equal(await cards.count(), 1)
  await page.getByRole('button', { name: /我的收藏/ }).click()
  await page.getByText('Notes', { exact: true }).first().waitFor()
  assert.equal(await cards.count(), 1)
  await page
    .locator('nav')
    .getByRole('button', { name: /前台服务/ })
    .click()
  await button('卡片视图').click()
  await page.locator('.section h2 button').first().click()
  await button('调整顺序').click()
  await button('后移').first().click()
  await button('完成排序').click()
  await page.reload()
  await cards.first().waitFor()
  assert.equal(await cards.first().locator('h3').textContent(), 'Notes')
  await button('调整顺序').click()
  const slots = page.locator('.slot')
  await slots.first().dragTo(slots.nth(1))
  assert.equal(await cards.first().locator('h3').textContent(), '影音中心')
  await button('恢复默认顺序').click()
  await button('完成排序').click()
  await page.getByRole('button', { name: /异常中心/ }).click()
  await page.getByText(/503 Service/).waitFor()
  assert.equal(await cards.count(), 1)
  await button('收藏服务').click()
  await page.getByRole('button', { name: /我的收藏/ }).click()
  assert.equal(await cards.count(), 2)
  await page.keyboard.press('Control+k')
  await page.keyboard.type('worker')
  await page.getByText('匹配 1 项').waitFor()
  await page.keyboard.press('Enter')
  await page.locator('dialog').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('dialog').waitFor({ state: 'detached' })
  await page.evaluate(() => {
    window.open = (...args) => (window.opened = args)
  })
  await page.getByLabel('搜索', { exact: true }).fill('example.test')
  await page.keyboard.press('Enter')
  assert.deepEqual(await page.evaluate(() => window.opened), [link.url, '_blank', 'noopener,noreferrer'])
  await page.keyboard.press('Escape')
  await page
    .locator('nav')
    .getByRole('button', { name: /前台服务/ })
    .click()
  await button('设置').click()
  await button('精简概览').click()
  await page.reload()
  await page.locator('.minimal').waitFor()
  await button('设置').click()
  await button('精简概览').click()
  await button('设置').click()
  await page.setViewportSize({ width: 360, height: 800 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await fits()
  await button('筛选').click()
  await page.getByLabel('显示已隐藏').check()
  await page.getByText('已隐藏', { exact: true }).waitFor()
  await button('全部分类').click()
  await page.getByRole('button', { name: /后台服务/ }).click()
  await page.getByText('未发布端口').waitFor()
  await button('全部分类').click()
  await page.getByRole('button', { name: /常用网站/ }).click()
  await page.getByText(/503 Service/).waitFor()
  await fits()
  await page.setViewportSize({ width: 320, height: 700 })
  await fits()
  await button('编辑').click()
  await page.locator('dialog').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('dialog').waitFor({ state: 'detached' })
  stale = true
  await page
    .locator('nav')
    .getByRole('button', { name: /前台服务/ })
    .click()
  await button('筛选').click()
  await page.getByLabel('显示已隐藏').uncheck()
  await page.getByText(/数据可能已过期/).waitFor()
  fail = true
  await page.getByLabel('显示已隐藏').check()
  await page.getByText(/读取失败/).waitFor()
  assert.equal(await cards.count(), 4)
  fail = false
  empty = true
  await page.reload()
  await page.getByText('暂无前台服务').waitFor()
  assert.deepEqual(errors, [])
})

test('ten ungrouped apps fit the desktop; diagnostics and secondary ports remain actionable', async (t) => {
  const server = await preview({
    configFile: false,
    preview: { host: '127.0.0.1', port: 0 },
    logLevel: 'error',
  })
  t.after(() => server.close())
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'zh-CN' })
  page.setDefaultTimeout(6000)
  const entries = [
    '影音中心',
    '相册',
    'Studio / 创作工作台',
    '文件库',
    '数据库管理',
    '下载中心',
    '个人笔记',
    '音乐',
    '备份与同步',
    '家庭服务监控面板',
  ].map((name, i) => {
    const port = 8100 + i
    const link = {
      hostPort: port,
      source: 'published-port',
      reachability: 'reachable',
      url: 'http://nas.test:' + port,
    }
    const item = service('home-app-' + i, {
      group: '',
      pageTitle: name,
      icon: [
        'film',
        'camera',
        'server',
        'folder',
        'database',
        'globe',
        'notes',
        'music',
        'disk',
        'shield',
      ][i],
      primaryLink: link,
      primaryUrl: link.url,
      linkSource: link.source,
      links: [link],
      reachability: 'reachable',
      lastProbeAt: '2026-03-10T09:20:00Z',
      lastProbeStatus: '200 OK',
    })
    if (i === 2) item.links.push({ ...link, hostPort: 9001, url: 'http://nas.test:9001' })
    if (i === 4) {
      item.lastError = 'probe failed'
      item.links.push({
        ...link,
        hostPort: 9002,
        url: 'http://nas.test:9002',
        reachability: 'unconfirmed',
      })
    }
    return item
  })
  let probed = false
  await page.route('**/api/v1/**', (route) => {
    const req = route.request(),
      u = new URL(req.url())
    if (req.method() === 'POST') {
      probed = u.pathname === '/api/v1/services/home%2Fhome-app-4/probe'
      entries[4].links.pop()
      delete entries[4].lastError
      return route.fulfill({ json: entries[4] })
    }
    if (u.pathname.endsWith('/services')) return route.fulfill({ json: { services: entries } })
    if (u.pathname.endsWith('/status'))
      return route.fulfill({
        json: { docker: { available: true }, lastReconcileAt: '2026-03-10T09:20:00Z' },
      })
    return route.fulfill({
      json: {
        settings: { mockIps: { frontend: '192.0.2.1' } },
        customTabs: [{ id: 'web', name: '常用网站', links: [link] }],
      },
    })
  })
  await page.goto(server.resolvedUrls.local[0])
  const cards = page.locator('article')
  await cards.first().waitFor()
  assert.equal(await cards.count(), 10)
  assert.ok(
    await cards.evaluateAll((nodes) =>
      nodes.every((n) => n.getBoundingClientRect().bottom <= innerHeight),
    ),
  )
  assert.equal(await cards.nth(2).locator('.link a').nth(1).getAttribute('href'), 'http://nas.test:9001')
  assert.equal(await page.locator('a[href$=":9002"]').count(), 0)
  assert.equal(
    await cards.first().evaluate((n) => {
      const { x, y } = n.getBoundingClientRect()
      return document.elementFromPoint(x + 29, y + 27).closest('a')?.href
    }),
    'http://nas.test:8100/',
  )
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/desktop.png' })
  await page.getByRole('button', { name: /主题/ }).click()
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
  await page.reload()
  await cards.first().waitFor()
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
  for (const width of [1024, 768, 390, 360, 320]) {
    await page.setViewportSize({ width, height: 800 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    if (width === 360 && process.env.SHOTS)
      await page.screenshot({ path: process.env.SHOTS + '/mobile.png', fullPage: true })
  }
  await page.getByRole('button', { name: '全部分类' }).click()
  await page
    .locator('nav')
    .getByRole('button', { name: /异常中心/ })
    .click()
  await page.getByText(':9002 未响应').waitFor()
  // Both the failing Docker port and the unrelated external HTTP 503 must be visible.
  assert.equal(await cards.count(), 2)
  await cards.filter({ hasText: ':9002 未响应' }).getByRole('button', { name: '重新探测' }).click()
  await page.getByText(':9002 未响应').waitFor({ state: 'detached' })
  assert.equal(await cards.count(), 1)
  await page.getByText(/503 Service/).waitFor()
  assert.ok(probed)
})
