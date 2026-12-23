import { beforeEach, expect, test, vi } from 'vitest'

type CacheOptions = { shouldBypassCache: (event: object) => Promise<boolean> }
type Handler = (event: object) => unknown
const cache = vi.hoisted(() => ({ options: {} as { handler: CacheOptions }, requests: [] as object[], loadsBefore: [] as number[] }))
const useRuntimeConfig = vi.hoisted(() => vi.fn(() => ({ public: { i18n: {} } })))
const getMergedMessages = vi.hoisted(() => vi.fn((locale: string) => ({ [locale]: {} })))
const options = vi.hoisted(() => ({
  localeCodes: ['en', 'en-US', 'de'],
  localeLoaders: { 'en': [{ cache: true }], 'en-US': [{ cache: true }], 'de': [{ cache: false }] },
  vueI18nConfigs: [vi.fn(() => Promise.resolve({ fallbackLocale: 'en' }))],
}))

vi.mock('nitropack/runtime', () => ({
  defineCachedEventHandler: (handler: Handler, opts: CacheOptions) => {
    cache.options.handler = opts
    return (event: object) => {
      cache.requests.push(event)
      cache.loadsBefore.push(getMergedMessages.mock.calls.length)
      return handler(event)
    }
  },
  useRuntimeConfig,
}))
vi.mock('#build/i18n-options.mjs', () => options)
vi.mock('#internal/i18n-options.mjs', () => options)
// what the nitro build replaces the Nuxt app with
vi.mock('#app', () => ({ useNuxtApp: () => ({ runWithContext: (fn: () => unknown) => fn() }) }))
vi.mock('../src/runtime/server/utils/messages', () => ({ getMergedMessages }))
vi.stubGlobal('__I18N_LOCALE_HASHES__', { 'en': 'abcd1234', 'en-US': 'abcd1234' })

const { default: handler } = await import('../src/runtime/server/routes/messages')

function request(locale: string, hash: string) {
  const headers: Record<string, string> = {}
  const event = { context: { params: { locale, hash } }, node: { res: { setHeader: (name: string, value: string) => (headers[name] = value) } } }
  return { event: event as never, headers }
}

beforeEach(() => {
  cache.requests.length = 0
  cache.loadsBefore.length = 0
  vi.clearAllMocks()
})

// `__I18N_CACHE__` is false in the test setup
test('(#4112) the handler stays out of the nitro cache without the message cache', async () => {
  await expect(cache.options.handler.shouldBypassCache({})).resolves.toBe(true)
})

test('a request with the hash of the build goes through the cache', async () => {
  const { event, headers } = request('en', 'abcd1234')

  await expect(handler(event)).resolves.toEqual({ en: {} })
  expect(cache.requests).toEqual([event])
  expect(headers).toEqual({})
})

// the second one joined to the cache key of `en-US` when the request hash was part of the key
test.each(['previous', 'US-abcd1234'])('any other hash is served without being cached (%s)', async (hash) => {
  const { event, headers } = request('en', hash)

  await expect(handler(event)).resolves.toEqual({ en: {} })
  expect(cache.requests).toEqual([])
  expect(headers).toEqual({ 'cache-control': 'no-store' })
})

test.each(['constructor', '__proto__', 'fr'])('a locale that is not configured is not found (%s)', async (locale) => {
  await expect(handler(request(locale, 'abcd1234').event)).rejects.toMatchObject({ statusCode: 404 })
  expect(cache.requests).toEqual([])
})

test('a locale is merged with its fallback locales, and cached when all of them are', async () => {
  vi.stubGlobal('__I18N_CACHE__', true)

  await handler(request('en-US', 'abcd1234').event)
  expect(getMergedMessages).toHaveBeenCalledWith('en-US', ['en'])
  await expect(cache.options.handler.shouldBypassCache(request('en-US', 'abcd1234').event)).resolves.toBe(false)
  await expect(cache.options.handler.shouldBypassCache(request('de', 'abcd1234').event)).resolves.toBe(true)

  vi.stubGlobal('__I18N_CACHE__', false)
})

// #4261 - nitro shares the pending call of a cached handler between requests, which a request
// cancelled mid-load on Cloudflare Workers never settles
test.each([[true, 1], [false, 0]])('messages are only loaded before the request enters the nitro cache on Cloudflare Workers (%s)', async (isWorkerd, loads) => {
  vi.stubGlobal('__I18N_CACHE__', true)
  if (isWorkerd) { vi.stubGlobal('WebSocketPair', class {}) }

  await handler(request('en', 'abcd1234').event)
  expect(cache.loadsBefore).toEqual([loads])

  Reflect.deleteProperty(globalThis, 'WebSocketPair')
  vi.stubGlobal('__I18N_CACHE__', false)
})

// nitro runs the cache checks and the handler on separate events that share the request context
test('a request resolves the vue-i18n options once, without the per-event runtime config', async () => {
  vi.stubGlobal('__I18N_CACHE__', true)
  const { event } = request('en', 'abcd1234')
  const inner = { ...(event as object) } as never

  await cache.options.handler.shouldBypassCache(event)
  await handler(inner)

  expect(options.vueI18nConfigs[0]).toHaveBeenCalledTimes(1)
  expect(useRuntimeConfig).not.toHaveBeenCalled()

  vi.stubGlobal('__I18N_CACHE__', false)
})
