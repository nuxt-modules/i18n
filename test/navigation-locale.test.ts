import { beforeEach, describe, expect, test, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { ref } from 'vue'

const hoisted = vi.hoisted(() => ({
  middlewares: [] as ((to: any, from: any) => unknown)[],
  states: new Map<string, ReturnType<typeof ref>>(),
  showError: vi.fn(),
}))

vi.mock('#imports', async () => {
  const { ref } = await import('vue')
  return {
    addRouteMiddleware: (_name: string, middleware: (to: any, from: any) => unknown) => {
      hoisted.middlewares.push(middleware)
    },
    createError: (error: { statusMessage: string }) => Object.assign(new Error(error.statusMessage), error),
    defineNuxtPlugin: (plugin: unknown) => plugin,
    defineNuxtRouteMiddleware: (middleware: unknown) => middleware,
    navigateTo: vi.fn(),
    showError: hoisted.showError,
    useCookie: () => ref(undefined),
    useRequestEvent: () => undefined,
    useRequestFetch: () => async () => ({}),
    useRequestURL: () => new URL('http://localhost/'),
    useState: (key: string, init?: () => unknown) => {
      if (!hoisted.states.has(key)) {
        hoisted.states.set(key, ref(typeof init === 'function' ? init() : init))
      }
      return hoisted.states.get(key)
    },
  }
})

vi.mock('../src/runtime/composable-context', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/runtime/composable-context')>()
  return { ...actual, createComposableContext: () => ({}) }
})

vi.mock('../src/runtime/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/runtime/utils')>()
  return {
    ...actual,
    detectLocale: (_nuxt: unknown, route: { path: string } | string) => {
      const path = typeof route === 'string' ? route : route.path
      return path.startsWith('/fr') ? 'fr' : 'en'
    },
    navigate: vi.fn(),
  }
})

vi.mock('#build/i18n-options.mjs', () => ({
  localeCodes: ['en', 'fr'],
  normalizedLocales: [
    { code: 'en', domains: [], defaultForDomains: [] },
    { code: 'fr', domains: [], defaultForDomains: [] },
  ],
  localeLoaders: {},
}))

vi.stubGlobal('__I18N_PRELOAD__', false)
vi.stubGlobal('__I18N_SERVER_REDIRECT__', false)
vi.stubGlobal('__I18N_APP_CONTEXT_CONFIG__', false)

const { createNuxtI18nContext } = await import('../src/runtime/context')
const { default: routeLocaleDetect } = await import('../src/runtime/plugins/route-locale-detect')

const component = { render: () => null }

async function createApp(skipSettingLocaleOnNavigate = false) {
  const locale = ref<'en' | 'fr'>('en')
  const vueI18n = { locale } as any
  const events: string[] = []
  const nuxt = {
    $router: undefined as unknown as ReturnType<typeof createRouter>,
    $config: {
      app: { baseURL: '/' },
      public: {
        i18n: {
          defaultLocale: 'en',
          rootRedirect: undefined,
          redirectStatusCode: 302,
          skipSettingLocaleOnNavigate,
          detectBrowserLanguage: undefined,
          domainLocales: undefined,
          baseUrl: '',
          experimental: { preserveScrollOnLocaleSwitch: false },
        },
      },
    },
    isHydrating: false,
    payload: {},
    callHook: vi.fn(async (name: string) => {
      events.push(name)
    }),
    runWithContext: (fn: () => unknown) => fn(),
  } as any

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'index', component },
      { path: '/about', name: 'about', component },
      { path: '/fr/about', name: 'about-fr', component },
    ],
  })
  nuxt.$router = router

  const ctx = createNuxtI18nContext(nuxt, vueI18n, 'en')
  nuxt._nuxtI18n = ctx
  ctx.loadMessages = vi.fn(async () => {})

  await routeLocaleDetect.setup(nuxt)
  const middleware = hoisted.middlewares.at(-1)!
  router.beforeEach((to, from) => middleware(to, from))
  router.beforeEach((to) => {
    if (to.query.abort) { return false }
  })

  return { nuxt, router, ctx, vueI18n, locale, events }
}

describe('locale switching on navigation', () => {
  beforeEach(() => {
    hoisted.middlewares.length = 0
    hoisted.states.clear()
    hoisted.showError.mockClear()
  })

  test('keeps the newer navigation pending when an older hook finishes late', async () => {
    const { router, nuxt, vueI18n, locale } = await createApp()
    await router.push('/about')
    const hookStarted = Promise.withResolvers<void>()
    const releaseHook = Promise.withResolvers<void>()
    const guardStarted = Promise.withResolvers<void>()
    const releaseGuard = Promise.withResolvers<void>()
    nuxt.callHook.mockImplementationOnce(() => {
      hookStarted.resolve()
      return releaseHook.promise
    })
    router.beforeResolve(() => {
      guardStarted.resolve()
      return releaseGuard.promise
    })
    const first = router.push('/fr/about?attempt=1')
    await hookStarted.promise
    const second = router.push('/fr/about?attempt=2')
    await guardStarted.promise
    const pending = vueI18n.__pendingLocalePromise
    releaseHook.resolve()
    await first
    releaseGuard.resolve()
    await second
    await pending
    expect(locale.value).toBe('fr')
    expect(vueI18n.__pendingLocale).toBeUndefined()
  })

  test.each([false, true])('settles a redirect to the current route (skip: %s)', async (skip) => {
    const { router, vueI18n, locale } = await createApp(skip)
    await router.push('/about')
    let pending: Promise<void> | undefined
    router.beforeResolve(() => {
      pending = vueI18n.__pendingLocalePromise
      return '/about'
    })
    expect(await router.push('/fr/about')).toBeTruthy()
    expect(router.currentRoute.value.path).toBe('/about')
    expect(locale.value).toBe('en')
    expect(vueI18n.__pendingLocale).toBeUndefined()
    expect(pending).toBeDefined()
    await pending
  })

  test.each(['abort', 'throw'])('retains a deferred locale after a later %s', async (failure) => {
    const { router, vueI18n, locale } = await createApp(true)
    await router.push('/about')
    await router.push('/fr/about')
    const pending = vueI18n.__pendingLocalePromise
    if (failure === 'abort') {
      expect(await router.push('/fr/about?abort=1')).toBeTruthy()
    } else {
      router.beforeResolve(() => { throw new Error('guard failed') })
      await expect(router.push('/about')).rejects.toThrow('guard failed')
    }
    expect(router.currentRoute.value.fullPath).toBe('/fr/about')
    expect(vueI18n.__pendingLocalePromise).toBe(pending)
    expect(vueI18n.__pendingLocale).toBe('fr')
    expect(locale.value).toBe('en')
    await vueI18n.__resolvePendingLocalePromise()
    await pending
    expect(locale.value).toBe('fr')
  })

  test('replaces a deferred locale only once the next navigation succeeds', async () => {
    const { router, vueI18n, locale } = await createApp(true)
    await router.push('/about')
    await router.push('/fr/about')
    const pending = vueI18n.__pendingLocalePromise
    router.beforeResolve(() => {
      expect(vueI18n.__pendingLocale).toBe('fr')
    })
    await router.push('/about')
    await pending
    expect(vueI18n.__pendingLocale).toBe('en')
    await vueI18n.__resolvePendingLocalePromise()
    expect(locale.value).toBe('en')
  })

  test('cancels the pending locale when a later guard throws', async () => {
    const { router, vueI18n, locale } = await createApp()
    await router.push('/about')
    router.beforeResolve(() => { throw new Error('guard failed') })
    await expect(router.push('/fr/about')).rejects.toThrow('guard failed')
    expect(vueI18n.__pendingLocale).toBeUndefined()
    expect(locale.value).toBe('en')
    await vueI18n.__pendingLocalePromise
  })

  test('settles a redirect back to the current locale after a hook override', async () => {
    const { router, vueI18n, nuxt } = await createApp()
    await router.push('/about')
    nuxt.callHook.mockImplementation(async (name: string, data: { newLocale: string }) => {
      if (name === 'i18n:beforeLocaleSwitch') { data.newLocale = 'en' }
    })
    router.beforeResolve(to => to.path === '/fr/about' ? '/' : undefined)
    await router.push('/fr/about')
    expect(router.currentRoute.value.path).toBe('/')
    expect(vueI18n.__pendingLocale).toBeUndefined()
    await vueI18n.__pendingLocalePromise
  })

  test('reports a failed localeSwitched hook and settles the pending change', async () => {
    const { router, nuxt, vueI18n, locale } = await createApp()
    await router.push('/about')
    const error = new Error('hook failed')
    nuxt.callHook.mockImplementation(async (name: string) => {
      if (name === 'i18n:localeSwitched') { throw error }
    })
    await router.push('/fr/about')
    await vi.waitFor(() => expect(hoisted.showError).toHaveBeenCalledWith(error))
    await vueI18n.__pendingLocalePromise
    expect(vueI18n.__pendingLocale).toBeUndefined()
    expect(locale.value).toBe('fr')
  })

  test('keeps the old locale when a navigation to a new locale prefix is aborted', async () => {
    const { router, vueI18n, locale, events } = await createApp()
    await router.push('/about')
    expect(locale.value).toBe('en')

    const failure = await router.push('/fr/about?abort=1')

    expect(failure).toBeTruthy()
    expect(locale.value).toBe('en')
    expect(vueI18n.__pendingLocale).toBeUndefined()
    expect(events.filter(name => name === 'i18n:localeSwitched')).toHaveLength(0)
  })

  test('switches the locale once a navigation to a new locale prefix succeeds', async () => {
    const { router, vueI18n, locale, events } = await createApp()
    await router.push('/about')
    expect(locale.value).toBe('en')

    const failure = await router.push('/fr/about')
    await vueI18n.__pendingLocalePromise

    expect(failure).toBeUndefined()
    expect(locale.value).toBe('fr')
    expect(vueI18n.__pendingLocale).toBeUndefined()
    expect(events.filter(name => name === 'i18n:localeSwitched')).toHaveLength(1)
  })

  test('leaves locale switching pending on successful navigation with `skipSettingLocaleOnNavigate`', async () => {
    const { router, vueI18n, locale } = await createApp(true)
    await router.push('/about')

    await router.push('/fr/about')

    expect(locale.value).toBe('en')
    expect(vueI18n.__pendingLocale).toBe('fr')

    await vueI18n.__resolvePendingLocalePromise?.()
    expect(locale.value).toBe('fr')
    expect(vueI18n.__pendingLocale).toBeUndefined()
  })

  test('drops a pending locale when that navigation is aborted with `skipSettingLocaleOnNavigate`', async () => {
    const { router, vueI18n, locale } = await createApp(true)
    await router.push('/about')

    const failure = await router.push('/fr/about?abort=1')
    await Promise.resolve()

    expect(failure).toBeTruthy()
    expect(locale.value).toBe('en')
    expect(vueI18n.__pendingLocale).toBeUndefined()
  })
})
