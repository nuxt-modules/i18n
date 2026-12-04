import { beforeEach, expect, test, vi } from 'vitest'

type CacheOptions = { shouldBypassCache: (event: object) => Promise<boolean> }
type Handler = (event: object) => unknown
const mocks = vi.hoisted(() => ({
  cache: {} as { handler: CacheOptions, function: CacheOptions },
  useRuntimeConfig: vi.fn(() => ({ public: { i18n: { defaultLocale: 'en' } } })),
  getMergedMessages: vi.fn((locale: string) => Promise.resolve({ [locale]: { hello: locale } })),
  setupVueI18nOptions: vi.fn(async (defaultLocale: string) => ({ locale: defaultLocale, defaultLocale, fallbackLocale: 'en', messages: {} })),
}))

vi.mock('#i18n-server-runtime', () => ({
  defineEventHandler: (handler: Handler) => handler,
  defineCachedFunction: (fn: Handler, opts: CacheOptions) => (mocks.cache.function = opts, fn),
  defineCachedHandler: (handler: Handler, opts: CacheOptions) => (mocks.cache.handler = opts, handler),
  getRouterParam: (event: { context: { params: Record<string, string> } }, name: string) => event.context.params[name],
  getRequestURL: () => new URL('http://localhost'),
  createError: (opts: { status: number }) => Object.assign(new Error(), { statusCode: opts.status }),
  setResponseHeader: () => {},
  useRuntimeConfig: mocks.useRuntimeConfig,
}))
vi.mock('#build/i18n-options.mjs', () => ({
  localeCodes: ['en', 'nl', 'de'],
  localeLoaders: {
    en: [{ key: 'en', cache: true }],
    nl: [{ key: 'nl', cache: true }],
    de: [{ key: 'de', cache: false }],
  },
  normalizedLocales: [],
  vueI18nConfigs: [],
}))
vi.mock('../src/runtime/shared/vue-i18n', () => ({
  setupVueI18nOptions: mocks.setupVueI18nOptions,
}))
vi.mock('../src/runtime/server/utils/messages', () => ({ getMergedMessages: mocks.getMergedMessages }))
vi.stubGlobal('__I18N_CACHE__', true)
vi.stubGlobal('__I18N_LOCALE_HASHES__', { en: 'abcd1234', nl: 'abcd1234', de: 'abcd1234' })

const { default: handler } = await import('../src/runtime/server/routes/messages')

const event = (locale: string, hash = 'abcd1234') => ({ context: { params: { locale, hash } } as Record<string, unknown> })

beforeEach(() => {
  mocks.useRuntimeConfig.mockClear()
  mocks.getMergedMessages.mockClear()
  mocks.setupVueI18nOptions.mockClear()
})

test('the messages of a locale are merged with its fallback locales', async () => {
  await expect(handler(event('nl') as never)).resolves.toEqual({ nl: { hello: 'nl' } })
  expect(mocks.getMergedMessages).toHaveBeenCalledWith('nl', ['en'])

  await expect(handler(event('en') as never)).resolves.toEqual({ en: { hello: 'en' } })
  expect(mocks.getMergedMessages).toHaveBeenLastCalledWith('en', [])
})

test.each([['en', false], ['nl', false], ['de', true], ['fr', true], ['constructor', true]])(
  'the cache is bypassed for locales that are not cacheable (%s: %s)',
  async (locale, bypass) => {
    await expect(mocks.cache.handler.shouldBypassCache(event(locale))).resolves.toBe(bypass)
    await expect(mocks.cache.function.shouldBypassCache(event(locale))).resolves.toBe(bypass)
  },
)

test.each(['fr', 'constructor', '__proto__'])('a locale that is not configured is not found (%s)', async (locale) => {
  await expect(handler(event(locale) as never)).rejects.toMatchObject({ statusCode: 404 })
  expect(mocks.getMergedMessages).not.toHaveBeenCalled()
})

test('an i18n context on the event is used as is', async () => {
  const e = event('nl')
  e.context.nuxtI18n = { localeConfigs: { nl: { cacheable: false, fallbacks: ['de'] } } }

  await expect(mocks.cache.handler.shouldBypassCache(e)).resolves.toBe(true)
  await expect(mocks.cache.function.shouldBypassCache(e)).resolves.toBe(true)
  await expect(handler(e as never)).resolves.toEqual({ nl: { hello: 'nl' } })
  expect(mocks.getMergedMessages).toHaveBeenCalledWith('nl', ['de'])
})

// the route only needs the locale configs - on nitropack 2 the runtime config of an event is a deep copy
test('a messages request does not read the runtime config', async () => {
  const e = event('nl')
  await mocks.cache.handler.shouldBypassCache(e)
  await mocks.cache.function.shouldBypassCache(e)
  await handler(e as never)

  expect(mocks.useRuntimeConfig).not.toHaveBeenCalled()
})

// the inner cached function of nitro gets a new event that shares the context of the request
test.each(['nl', 'de'])('the vue-i18n options are resolved once per request (%s)', async (locale) => {
  const e = event(locale)
  const inner = { context: e.context }
  await mocks.cache.handler.shouldBypassCache(e)
  await mocks.cache.function.shouldBypassCache(inner)
  await handler(inner as never)

  expect(mocks.setupVueI18nOptions).toHaveBeenCalledTimes(1)
})
