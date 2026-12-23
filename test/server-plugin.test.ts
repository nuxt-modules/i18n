import { expect, test, vi } from 'vitest'
import { deepCopy } from '@intlify/shared'

const removeItem = vi.hoisted(() => vi.fn())
const getKeys = vi.hoisted(() => vi.fn())
const setupVueI18nOptions = vi.hoisted(() => vi.fn())
const getMergedMessages = vi.hoisted(() => vi.fn())
const detector = vi.hoisted(() => ({ localeDetector: null as unknown }))

const runtimeConfig = () => ({ public: { i18n: { defaultLocale: 'en', detectBrowserLanguage: false } } })

vi.mock('nitropack/runtime', () => ({
  defineNitroPlugin: (plugin: unknown) => plugin,
  useRuntimeConfig: runtimeConfig,
  useStorage: () => ({ getKeys, removeItem }),
}))
vi.mock('#imports', () => ({ useRuntimeConfig: runtimeConfig }))
vi.mock('#internal/i18n-locale-detector.mjs', () => detector)
vi.mock('#build/i18n-options.mjs', () => ({ localeCodes: ['en', 'en-US'], localeLoaders: {} }))
vi.mock('../src/runtime/shared/vue-i18n', () => ({ setupVueI18nOptions }))
vi.mock('../src/runtime/server/utils/messages', () => ({ getMergedMessages }))
vi.mock('@intlify/shared', async (importOriginal) => {
  const shared = await importOriginal<typeof import('@intlify/shared')>()
  return { ...shared, deepCopy: vi.fn(shared.deepCopy) }
})


async function bootPlugin(hook = vi.fn()) {
  const { default: plugin } = await import('../src/runtime/server/plugin')
  // nitro does not await plugins, so neither does this
  plugin({ hooks: { hook } } as never)
  return hook
}

test('registers its hooks while the cache cleanup is pending', async () => {
  getKeys.mockReturnValue(new Promise(() => {}))

  const hook = await bootPlugin()
  await new Promise(resolve => setTimeout(resolve))

  expect(hook.mock.calls.map(([name]) => name)).toEqual(['request', 'render:before', 'render:html'])
})

test('clears the cached message handlers on startup', async () => {
  getKeys.mockResolvedValue(['nitro:handlers:i18n:en.json'])

  await bootPlugin()

  await vi.waitFor(() => expect(removeItem).toHaveBeenCalledWith('nitro:handlers:i18n:en.json'))
  expect(getKeys).toHaveBeenCalledWith('nitro:handlers:i18n')
})

test('clears the cache without waiting for the locale detector options', async () => {
  detector.localeDetector = () => 'en'
  setupVueI18nOptions.mockReturnValue(new Promise(() => {}))
  getKeys.mockResolvedValue(['nitro:handlers:i18n:en.json'])

  await bootPlugin()

  await vi.waitFor(() => expect(removeItem).toHaveBeenCalledWith('nitro:handlers:i18n:en.json'))
})

test('a failing cache storage does not fail the plugin', async () => {
  getKeys.mockRejectedValue(new Error('storage unavailable'))

  const hook = await bootPlugin()
  await new Promise(resolve => setTimeout(resolve))

  expect(hook).toHaveBeenCalled()
})

test('a vue-i18n config fetching from this server does not wait on its own request', async () => {
  detector.localeDetector = () => 'en'
  const hook = vi.fn()
  const loaded = vi.fn()
  setupVueI18nOptions.mockImplementation(async () => {
    await new Promise(resolve => setTimeout(resolve))
    // an internal `$fetch` runs the request hooks of the server it is called from
    const handlers = hook.mock.calls.filter(([name]) => name === 'request').map(([, handler]) => handler)
    await Promise.all(handlers.map(handler => handler({ path: '/api/messages', context: {} })))
    loaded()
    return { locale: 'en', fallbackLocale: false, messages: {} }
  })

  await bootPlugin(hook)

  await vi.waitFor(() => expect(loaded).toHaveBeenCalled())
})

test('the server translator loads a locale with its fallback locales, without the i18n context', async () => {
  detector.localeDetector = () => 'en-US'
  setupVueI18nOptions.mockResolvedValue({ locale: 'en', fallbackLocale: 'en', messages: {} })
  getMergedMessages.mockResolvedValue({ 'en': { hello: 'Hello' }, 'en-US': { color: 'Color' } })
  const hook = vi.fn()
  const event = { path: '/api/translate', context: {} as Record<string, any> }

  await bootPlugin(hook)
  await vi.waitFor(() => expect(hook).toHaveBeenCalledWith('afterResponse', expect.any(Function)))
  for (const [name, handler] of hook.mock.calls) {
    if (name === 'request') { await handler(event) }
  }
  await event.context._i18nLocale(event)

  expect(getMergedMessages).toHaveBeenCalledWith('en-US', ['en'])
  expect(event.context.i18n.messages).toEqual({ 'en': { hello: 'Hello' }, 'en-US': { color: 'Color' } })
  expect(event.context.nuxtI18n).toBeUndefined()
})

test('the server translator copies cached messages into its context once', async () => {
  detector.localeDetector = () => 'en'
  setupVueI18nOptions.mockResolvedValue({ locale: 'en', fallbackLocale: false, messages: {} })
  // cached messages are frozen and the same object on every request
  const cached = Object.freeze({ en: Object.freeze({ hello: 'Hello' }) })
  getMergedMessages.mockResolvedValue(cached)
  const hook = vi.fn()
  const event = { path: '/api/translate', context: {} as Record<string, any> }

  await bootPlugin(hook)
  await vi.waitFor(() => expect(hook).toHaveBeenCalledWith('afterResponse', expect.any(Function)))
  for (const [name, handler] of hook.mock.calls) {
    if (name === 'request') { await handler(event) }
  }
  vi.mocked(deepCopy).mockClear()
  await event.context._i18nLocale(event)
  await event.context._i18nLocale(event)
  expect(deepCopy).toHaveBeenCalledTimes(1)

  // messages that are not cached are a new object on every request
  getMergedMessages.mockResolvedValue({ en: { hello: 'Hi' } })
  await event.context._i18nLocale(event)
  expect(event.context.i18n.messages).toEqual({ en: { hello: 'Hi' } })

  // a request still holding the cached object of before replaces them again
  getMergedMessages.mockResolvedValue(cached)
  await event.context._i18nLocale(event)
  expect(event.context.i18n.messages).toEqual({ en: { hello: 'Hello' } })
})
