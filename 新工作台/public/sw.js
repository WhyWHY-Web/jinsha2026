const CACHE_PREFIX = 'jinsha-shell-'
const CACHE_NAME = CACHE_PREFIX + 'v1'

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME).catch(() => null)
    if (cache) {
      await cache.addAll(['/']).catch(() => {})
      await cache.add('/index.html').catch(() => {})
    }
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys()
    await Promise.all(
      keys
        .filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
        .map(key => caches.delete(key))
    )
    await self.clients.claim()
  })())
})

function isShellOrFontAsset(pathname) {
  if (pathname === '/' || pathname === '/index.html') return true
  if (pathname.startsWith('/fonts/')) return true
  if (pathname.startsWith('/assets/')) {
    return !/^\/assets\/source\/(?:terrain|imagery|regional-dem)\//.test(pathname)
  }
  return false
}

self.addEventListener('fetch', event => {
  const { request } = event
  if (
    request.method !== 'GET' ||
    request.cache === 'no-store' ||
    request.headers.has('Authorization') ||
    request.headers.has('Range')
  ) {
    return
  }

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/api/')) return
  if (!isShellOrFontAsset(url.pathname)) return

  const isDocument = url.pathname === '/' || url.pathname === '/index.html'
  const cacheKey = isDocument ? new URL('/', self.location.origin).href : request

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME).catch(() => null)
    const cached = await cache?.match(cacheKey).catch(() => null)

    const networkPromise = fetch(request).then(async response => {
      if (response && response.ok && response.type === 'basic' && cache) {
        await cache.put(cacheKey, response.clone()).catch(() => {})
      }
      return response
    })

    if (cached) {
      event.waitUntil(networkPromise.catch(() => {}))
      return cached
    }

    return networkPromise.catch(async error => {
      if (request.mode === 'navigate' && cache) {
        const fallback = await cache.match(new URL('/', self.location.origin).href).catch(() => null)
        if (fallback) return fallback
      }
      throw error
    })
  })())
})
