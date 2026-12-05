import { describe, test, expect, vi, beforeAll } from 'vitest'
import { createRoutingContext, type RoutingContext } from '../src/runtime/routing/context'
import { createMemoryHistory, createRouter, type RouteLocationRaw, type Router } from 'vue-router'
import {
  localePath as _localePath,
  switchLocalePath as _switchLocalePath,
  localeRoute as _localeRoute,
  isLocaleSwitch as _isLocaleSwitch
} from '../src/runtime/routing/routing'
import { ref, unref } from 'vue'
import { buildNuxt, loadNuxt } from '@nuxt/kit'
import { resolve } from 'pathe'
import { localizeRoutes } from '../src/routing'
import { resolveDomainRoutes } from '../src/runtime/routing/domain'
import { createTestBaseUrls, getNormalizedLocales } from './pages/utils'
import { resolveDefaultLocale } from '../src/runtime/shared/locales'
import type { NuxtPage } from '@nuxt/schema'
import type { Strategies } from '#internal-i18n-types'
import { LocalizableRoute } from '../src/kit/gen'

const DEFAULT_LOCALE = 'en'

const routingOptions = {
  differentDomains: false,
  routesNameSeparator: '___',
  defaultLocaleRouteNameSuffix: 'default',
  trailingSlash: false,
  defaultLocale: DEFAULT_LOCALE,
  defaultDirection: 'ltr' as const
}

const i18nMock = {
  locale: ref('en'),
  locales: ref(getNormalizedLocales([
    { code: 'en', language: 'en-US' },
    { code: 'ja', language: 'ja-JP' }
  ])),
  baseUrl: ref('http://localhost')
}

// load fixture pages once, shared across strategy suites (also updates i18nMock)
let _pages: Promise<NuxtPage[]> | undefined
const loadPages = () => (_pages ??= loadFixtureAndRoutes())
async function loadFixtureAndRoutes() {
  const nuxt = await loadNuxt({
    rootDir: resolve(process.cwd(), './test/fixtures/kit'),
    configFile: 'nuxt.config',
    dev: false
  })
  const locales = getNormalizedLocales(nuxt.options.i18n.locales)
  i18nMock.locale.value = locales[0].code
  // kept normalized - `localizeRoutes` and the routing context both read the domain fields
  i18nMock.locales.value = locales.map(x => ({ ...x, language: x.language ?? x.code }))
  i18nMock.baseUrl.value = String(nuxt.options.i18n.baseUrl)
  try {
    return await new Promise<NuxtPage[]>(res => {
      nuxt.hook('pages:resolved', pages => res(pages))
      buildNuxt(nuxt)
    })
  } finally {
    nuxt.close()
  }
}

const STRATEGIES = ['prefix_and_default', 'prefix_except_default', 'prefix', 'no_prefix'] as const

/**
 * Expected path builder matching `prefixPath` in specs/routing/routing-tests.ts,
 * extended to account for the default locale being unprefixed in the
 * `prefix_except_default` and `prefix_and_default` strategies.
 */
function createPrefixPath(strategy: Strategies) {
  return (path: string = '/', locale: string = DEFAULT_LOCALE) => {
    const prefixed = strategy === 'prefix' || (strategy !== 'no_prefix' && locale !== DEFAULT_LOCALE)
    if (!prefixed) {
      return path.startsWith('/') ? path : '/' + path
    }
    return ['/', locale, path === '/' ? undefined : path].filter(Boolean).join('')
  }
}

/** Expected localized route name for the given strategy */
function createRouteName(strategy: Strategies) {
  return (base: string, locale: string = DEFAULT_LOCALE) => {
    if (strategy === 'no_prefix') { return base }
    if (strategy === 'prefix_and_default' && locale === DEFAULT_LOCALE) {
      return `${base}___${locale}___default`
    }
    return `${base}___${locale}`
  }
}

describe.each(STRATEGIES)('routing context (strategy: %s)', strategy => {
  const pp = createPrefixPath(strategy)
  const rn = createRouteName(strategy)
  let router: Router
  let ctx: RoutingContext

  beforeAll(async () => {
    const pages = await loadPages()


    const localized = localizeRoutes(pages as LocalizableRoute[], {
      ...routingOptions,
      strategy,
      locales: unref(i18nMock.locales)
    })
    router = createRouter({ routes: localized as any, history: createMemoryHistory() })
    ctx = createRoutingContext({
      router,
      defaultLocale: DEFAULT_LOCALE,
      configuredDefaultLocale: DEFAULT_LOCALE,
      strategy,
      routing: strategy !== 'no_prefix',
      domains: false,
      trailingSlash: false,
      strictSeo: false,
      compactRoutes: false,
      getLocale: () => unref(i18nMock.locale),
      getLocales: () => unref(i18nMock.locales),
      getBaseUrl: () => unref(i18nMock.baseUrl),
      getCanonicalBaseUrl: () => unref(i18nMock.baseUrl),
      getHost: () => 'localhost'
    })
  })

  const localePath = (route: RouteLocationRaw, locale?: string) => _localePath(ctx, route, locale)
  const localeRoute = (route: RouteLocationRaw, locale?: string) => _localeRoute(ctx, route, locale)
  const switchLocalePath = (locale: string) => _switchLocalePath(ctx, locale)

  test('localePath', async () => {
    await router.push(pp('/'))

    // path
    expect(localePath('/')).toEqual(pp('/'))
    expect(localePath('/about', 'ja')).toEqual(pp('/about', 'ja'))

    // name
    expect(localePath('index', 'ja')).toEqual(pp('/', 'ja'))
    expect(localePath('about')).toEqual(pp('/about'))

    // pathMatch
    expect(localePath('pathMatch')).toEqual(pp('/'))
    expect(localePath('pathMatch', 'ja')).toEqual(pp('', 'ja'))

    // object
    expect(localePath({ name: 'about' }, 'ja')).toEqual(pp('/about', 'ja'))

    // omit name & path
    expect(localePath({ state: { foo: 1 } })).toEqual(pp('/'))

    // preserve query parameters
    expect(localePath({ query: { foo: 1 } })).toEqual(pp('?foo=1'))
    expect(localePath({ path: '/', query: { foo: 1 } })).toEqual(pp('?foo=1'))
    expect(localePath({ name: 'about', query: { foo: 1 } })).toEqual(pp('/about?foo=1'))
    expect(localePath({ path: '/about', query: { foo: 1 } })).toEqual(pp('/about?foo=1'))
    expect(localePath('/?foo=1')).toEqual(pp('?foo=1'))
    expect(localePath('/about?foo=1')).toEqual(pp('/about?foo=1'))
    expect(localePath('/about?foo=1&test=2')).toEqual(pp('/about?foo=1&test=2'))
    // params are re-encoded only when the path resolver matches a route record and re-resolves
    // it by name; `prefix` (exact-path lookup misses param routes) and `no_prefix` (no path
    // resolver) pass the raw path through
    const encodesParams = strategy === 'prefix_and_default' || strategy === 'prefix_except_default'
    expect(localePath('/path/as a test?foo=bar sentence')).toEqual(
      pp(encodesParams ? '/path/as%20a%20test?foo=bar+sentence' : '/path/as a test?foo=bar+sentence')
    )
    expect(localePath('/path/as%20a%20test?foo=bar%20sentence')).toEqual(pp('/path/as%20a%20test?foo=bar+sentence'))
    // (#4098) escapes in a param survive resolution instead of decoding into delimiters
    expect(localePath('/path/a%23b%3Fc%2Fd%25e')).toEqual(pp('/path/a%23b%3Fc%2Fd%25e'))
    expect(localePath('/blog/my%20post%20%231')).toEqual(pp('/blog/my%20post%20%231'))

    // (#4098) '#' and '?' must stay escaped even when normalizesEncoding decodes the
    // rest of the path — left literal, they'd be misread as an actual fragment/query
    // delimiter by the second `router.resolve()` call in `resolveRoute`, truncating the path
    expect(localePath('/path/as%20a%20test%23one?foo=bar')).toEqual(
      normalizesEncoding ? pp('/path/as a test%23one?foo=bar') : pp('/path/as%20a%20test%23one?foo=bar')
    )
    // same for an encoded '?' within the path itself, distinct from the real '?foo=bar'
    // query delimiter that follows it — only the former must stay percent-encoded
    expect(localePath('/path/as%20a%20test%3Fone?foo=bar')).toEqual(
      normalizesEncoding ? pp('/path/as a test%3Fone?foo=bar') : pp('/path/as%20a%20test%3Fone?foo=bar')
    )

    // preserve hash
    expect(localePath({ path: '/about', hash: '#foo=bar' })).toEqual(pp('/about#foo=bar'))

    // undefined path
    expect(localePath('/vue-i18n')).toEqual(pp('/vue-i18n'))
    // undefined name
    expect(localePath('vue-i18n')).toEqual('')

    // external
    expect(localePath('https://github.com')).toEqual('https://github.com')
    expect(localePath('mailto:example@mail.com')).toEqual('mailto:example@mail.com')
    expect(localePath('tel:+31612345678')).toEqual('tel:+31612345678')

    // (#3840) localized route as parameter
    // https://github.com/vuejs/router/blob/main/packages/router/CHANGELOG.md#414-2022-08-22
    const warn = vi.spyOn(console, 'warn')
    expect(localePath(router.currentRoute.value, 'ja')).toEqual(pp('/', 'ja'))
    expect(localePath({ name: 'index___en' }, 'ja')).toEqual(pp('/', 'ja'))
    expect(warn.mock.calls.find(call => String(call[0]).includes('Discarded invalid param(s)'))).toBeUndefined()
    warn.mockRestore()
  })

  test('localeRoute', async () => {
    await router.push(pp('/'))

    expect(localeRoute('/')).toMatchObject({
      fullPath: pp('/'),
      path: pp('/'),
      name: rn('index'),
      href: pp('/')
    })

    expect(localeRoute('index', 'ja')).toMatchObject({
      fullPath: pp('/', 'ja'),
      path: pp('/', 'ja'),
      name: rn('index', 'ja'),
      href: pp('/', 'ja')
    })

    expect(localeRoute('about')).toMatchObject({
      fullPath: pp('/about'),
      path: pp('/about'),
      name: rn('about'),
      href: pp('/about')
    })

    expect(localeRoute('/about', 'ja')).toMatchObject({
      fullPath: pp('/about', 'ja'),
      path: pp('/about', 'ja'),
      name: rn('about', 'ja'),
      href: pp('/about', 'ja')
    })

    expect(localeRoute({ name: 'about' }, 'ja')).toMatchObject({
      fullPath: pp('/about', 'ja'),
      name: rn('about', 'ja')
    })

    // name
    expect(localeRoute('pathMatch')).toMatchObject({
      fullPath: pp('/'),
      name: rn('pathMatch')
    })
    expect(localeRoute('pathMatch', 'ja')).toMatchObject({
      fullPath: pp('', 'ja'),
      name: rn('pathMatch', 'ja')
    })

    // undefined path
    expect(localeRoute('/vue-i18n', 'ja')).toMatchObject({
      fullPath: pp('/vue-i18n', 'ja'),
      name: rn('pathMatch', 'ja'),
      params: { pathMatch: ['vue-i18n'] }
    })

    // undefined name
    expect(localeRoute('vue-i18n', 'ja')).toBeUndefined()

    // (#4098) href must reflect the same '#'/'?' escaping fix as fullPath/path — true for
    // every strategy: normalizesEncoding strategies re-escape it after decoding, the others
    // never decoded it in the first place
    expect(localeRoute('/blog%23one', 'ja')).toMatchObject({
      fullPath: pp('/blog%23one', 'ja'),
      href: pp('/blog%23one', 'ja'),
      name: rn('pathMatch', 'ja')
    })
  })

  test('switchLocalePath', async () => {
    await router.push(pp('/'))
    expect(switchLocalePath('en')).toEqual(pp('/', 'en'))
    expect(switchLocalePath('ja')).toEqual(pp('/', 'ja'))
    // resolving an unsupported locale fails and returns an empty path,
    // except in `no_prefix` where route names and paths are not localized
    expect(switchLocalePath('undefined')).toEqual(strategy === 'no_prefix' ? pp('/') : '')

    await router.push(pp('/about', 'ja'))
    expect(switchLocalePath('en')).toEqual(pp('/about', 'en'))
    expect(switchLocalePath('ja')).toEqual(pp('/about', 'ja'))

    // preserve query parameters
    await router.push(pp('/about', 'ja') + '?foo=1&test=2')
    expect(switchLocalePath('en')).toEqual(pp('/about', 'en') + '?foo=1&test=2')
    expect(switchLocalePath('ja')).toEqual(pp('/about', 'ja') + '?foo=1&test=2')

    await router.push(pp('/about', 'ja') + '?foo=bär&four=四&foo=bar')
    expect(switchLocalePath('en')).toEqual(pp('/about', 'en') + '?foo=b%C3%A4r&foo=bar&four=%E5%9B%9B')
    expect(switchLocalePath('ja')).toEqual(pp('/about', 'ja') + '?foo=b%C3%A4r&foo=bar&four=%E5%9B%9B')

    await router.push(pp('/about', 'ja') + '?foo=é')
    expect(switchLocalePath('ja')).toEqual(pp('/about', 'ja') + '?foo=%C3%A9')

    // preserve hash
    await router.push(pp('/about', 'ja') + '#foo=bar')
    expect(switchLocalePath('en')).toEqual(pp('/about', 'en') + '#foo=bar')
    expect(switchLocalePath('ja')).toEqual(pp('/about', 'ja') + '#foo=bar')

    // encode unicode dynamic params
    await router.push(pp('/count/三', 'ja'))
    expect(switchLocalePath('en')).toEqual(pp('/count/%E4%B8%89', 'en'))
    expect(switchLocalePath('ja')).toEqual(pp('/count/%E4%B8%89', 'ja'))

    await router.push(pp('/count/三', 'ja') + '?foo=bär&four=四&foo=bar')
    expect(switchLocalePath('en')).toEqual(pp('/count/%E4%B8%89', 'en') + '?foo=b%C3%A4r&foo=bar&four=%E5%9B%9B')
    expect(switchLocalePath('ja')).toEqual(pp('/count/%E4%B8%89', 'ja') + '?foo=b%C3%A4r&foo=bar&four=%E5%9B%9B')

    // (#2909) reserved characters stay in the param instead of becoming a hash
    await router.push(pp('/count/my-blog-post%23number1', 'ja'))
    expect(switchLocalePath('en')).toEqual(pp('/count/my-blog-post%23number1', 'en'))
    expect(switchLocalePath('ja')).toEqual(pp('/count/my-blog-post%23number1', 'ja'))

    // (#4079) params keep their own escapes - `%23` is literal text here, not a `#`
    await router.push(pp('/count/C%2523', 'ja'))
    expect(switchLocalePath('en')).toEqual(pp('/count/C%2523', 'en'))
    expect(switchLocalePath('ja')).toEqual(pp('/count/C%2523', 'ja'))

    // (#4079) static non-ASCII segments are encoded into the route record at build time
    await router.push(pp('/%E7%B4%84', 'ja'))
    expect(switchLocalePath('en')).toEqual(pp('/%E7%B4%84', 'en'))
    expect(switchLocalePath('ja')).toEqual(pp('/%E7%B4%84', 'ja'))
  })

  test('isLocaleSwitch', async () => {
    const isLocaleSwitch = (path: string) => _isLocaleSwitch(ctx, router.resolve(path), router.currentRoute.value)
    // unprefixed routes have no other locale to navigate to
    const localized = strategy !== 'no_prefix'

    await router.push(pp('/about', 'ja') + '?foo=1#bar')
    expect(isLocaleSwitch(pp('/about', 'en') + '?foo=1#bar')).toBe(localized)
    // another page, the same locale, or a new hash to scroll to
    expect(isLocaleSwitch(pp('/', 'en'))).toBe(false)
    expect(isLocaleSwitch(pp('/', 'ja'))).toBe(false)
    expect(isLocaleSwitch(pp('/about', 'en') + '?foo=1#other')).toBe(false)

    await router.push(pp('/count/1', 'ja'))
    expect(isLocaleSwitch(pp('/count/1', 'en'))).toBe(localized)
    expect(isLocaleSwitch(pp('/count/2', 'en'))).toBe(false)

    // an encoded slash is part of the param, not a path separator
    await router.push(pp('/count/a%2Fb', 'ja'))
    expect(isLocaleSwitch(pp('/count/a%2Fb', 'en'))).toBe(localized)
    expect(isLocaleSwitch(pp('/count/a/b', 'en'))).toBe(false)
    await router.push(pp('/count/a%252Fb', 'ja'))
    expect(isLocaleSwitch(pp('/count/a%252Fb', 'en'))).toBe(localized)
    expect(isLocaleSwitch(pp('/count/a%2Fb', 'en'))).toBe(false)

    // a path written unencoded matches its encoded form
    await router.push(pp('/count/三', 'ja'))
    expect(isLocaleSwitch(pp('/count/三', 'en'))).toBe(localized)
    expect(isLocaleSwitch(pp('/count/%E4%B8%89', 'en'))).toBe(localized)

    // params localized with `useSetI18nParams`
    await router.push(pp('/count/1', 'ja'))
    router.currentRoute.value.meta.nuxtI18nInternal = { en: { id: 'one' } }
    expect(isLocaleSwitch(pp('/count/one', 'en'))).toBe(localized)
    expect(isLocaleSwitch(pp('/count/1', 'en'))).toBe(false)

    // a route without localized variants switches to an empty path, which is not the root
    const removeRoute = router.addRoute({ path: '/ja/unlocalized', component: {} })
    await router.push('/ja/unlocalized')
    expect(isLocaleSwitch(pp('/', 'en'))).toBe(false)
    removeRoute()
  })
})

describe('switchLocalePath with differentDomains', () => {
  const DOMAIN_LOCALES = getNormalizedLocales([
    { code: 'en', language: 'en', domain: 'en.example.com', defaultForDomains: ['en.example.com'] },
    { code: 'no', language: 'no', domain: 'en.example.com' },
    { code: 'fr', language: 'fr', domain: 'fr.example.com', defaultForDomains: ['fr.example.com'] }
  ])

  function createDomainContext(opts: {
    strategy: Strategies
    host: string
    locale: string
    locales?: typeof DOMAIN_LOCALES
    /** configured `defaultLocale`, the host's own default takes precedence over it */
    defaultLocale?: string
  }) {
    const locales = opts.locales ?? DOMAIN_LOCALES
    const localized = localizeRoutes([{ path: '/about', name: 'about' }] as LocalizableRoute[], {
      ...routingOptions,
      strategy: opts.strategy,
      defaultLocale: opts.defaultLocale ?? '',
      differentDomains: true,
      locales
    })
    // resolved the way the runtime does, rather than supplied, so the test cannot drift from it
    const hostDefault = resolveDefaultLocale(opts.host, opts.defaultLocale, locales)
    const router = createRouter({ routes: resolveDomainRoutes(localized as any, hostDefault, opts.strategy), history: createMemoryHistory() })

    const ctx = createRoutingContext({
      router,
      defaultLocale: hostDefault,
      configuredDefaultLocale: opts.defaultLocale ?? '',
      strategy: opts.strategy,
      routing: true,
      domains: true,
      trailingSlash: false,
      strictSeo: false,
      compactRoutes: false,
      getLocale: () => opts.locale,
      getLocales: () => locales,
      ...createTestBaseUrls({ locales, host: opts.host, protocol: 'http:', defaultLocale: opts.defaultLocale }),
      getHost: () => opts.host
    })
    return { router, ctx }
  }

  test('cross-domain links use the target domain shape', async () => {
    const { router, ctx } = createDomainContext({
      strategy: 'prefix_except_default',
      host: 'fr.example.com',
      locale: 'fr',
      defaultLocale: 'fr'
    })

    await router.push('/about')
    // off-host targets get absolute URLs in the target domain's shape
    expect(_switchLocalePath(ctx, 'en')).toBe('http://en.example.com/about')
    expect(_switchLocalePath(ctx, 'no')).toBe('http://en.example.com/no/about')
    // on-host targets navigate relative
    expect(_switchLocalePath(ctx, 'fr')).toBe('/about')
  })

  test('`strategy: prefix_and_default` falls back to unprefixing when no locale is a domain default', async () => {
    const { router, ctx } = createDomainContext({
      strategy: 'prefix_and_default',
      host: 'en.example.com',
      locale: 'en',
      defaultLocale: 'en',
      locales: getNormalizedLocales([
        { code: 'en', language: 'en', domain: 'en.example.com' },
        { code: 'fr', language: 'fr', domain: 'fr.example.com' }
      ])
    })

    // no `___default` variants exist to keep, so the host default is unprefixed instead
    const paths = Object.fromEntries(router.getRoutes().map(x => [x.name, x.path]))
    expect(paths['about___en']).toBe('/about')
    expect(paths['about___en___default']).toBeUndefined()

    await router.push('/about')
    expect(_localePath(ctx, '/about', 'en')).toBe('/about')
    expect(_switchLocalePath(ctx, 'en')).toBe('/about')
  })

  test('a host matching no configured domain links each locale to its own domain', async () => {
    const { router, ctx } = createDomainContext({
      strategy: 'prefix_except_default',
      host: 'staging.example.com',
      locale: 'fr'
    })

    await router.push('/fr/about')
    // no locale is served on this host, so every link is absolute in the target domain's shape
    // and stays consistent with the hreflang alternates, which are always absolute per locale
    expect(_switchLocalePath(ctx, 'en')).toBe('http://en.example.com/about')
    expect(_switchLocalePath(ctx, 'no')).toBe('http://en.example.com/no/about')
    expect(_switchLocalePath(ctx, 'fr')).toBe('http://fr.example.com/about')
  })

  test('`strategy: prefix_and_default` serves the host default unprefixed and prefixed', async () => {
    const { router, ctx } = createDomainContext({
      strategy: 'prefix_and_default',
      host: 'fr.example.com',
      locale: 'fr',
      defaultLocale: 'fr'
    })

    const paths = Object.fromEntries(router.getRoutes().map(x => [x.name, x.path]))
    // the host default keeps both variants, route names for it resolve to the `___default` form
    expect(paths['about___fr___default']).toBe('/about')
    expect(paths['about___fr']).toBe('/fr/about')
    // the other domains' unprefixed variants are removed
    expect(paths['about___en___default']).toBeUndefined()
    expect(paths['about___en']).toBe('/en/about')

    await router.push('/about')
    expect(_localePath(ctx, '/about', 'fr')).toBe('/about')
    expect(_switchLocalePath(ctx, 'fr')).toBe('/about')
    expect(_switchLocalePath(ctx, 'en')).toBe('http://en.example.com/about')
  })

  test('a locale the page is unavailable in produces no link', async () => {
    const { router, ctx } = createDomainContext({
      strategy: 'prefix_except_default',
      host: 'fr.example.com',
      locale: 'fr',
      defaultLocale: 'fr'
    })

    await router.push('/about')
    // the route does not resolve, joining an empty path would link to the target domain's home page
    expect(_switchLocalePath(ctx, 'xx')).toBe('')
  })

  test('`strategy: prefix` keeps prefixes in links for all locales', async () => {
    const { router, ctx } = createDomainContext({ strategy: 'prefix', host: 'fr.example.com', locale: 'fr' })

    await router.push('/fr/about')
    expect(_switchLocalePath(ctx, 'en')).toBe('http://en.example.com/en/about')
    expect(_switchLocalePath(ctx, 'no')).toBe('http://en.example.com/no/about')
    expect(_switchLocalePath(ctx, 'fr')).toBe('/fr/about')
  })

  test('on-host targets link relative, unprefixed for the host default locale', async () => {
    const { router, ctx } = createDomainContext({
      strategy: 'prefix_except_default',
      host: 'en.example.com',
      locale: 'no'
    })

    await router.push('/no/about')
    expect(_switchLocalePath(ctx, 'en')).toBe('/about')
    expect(_switchLocalePath(ctx, 'no')).toBe('/no/about')
    expect(_switchLocalePath(ctx, 'fr')).toBe('http://fr.example.com/about')
  })

  test('multi-domain locales on the current host all link relative', async () => {
    const domains = ['a.example.com', 'b.example.com']
    const locales = [
      { code: 'en', language: 'en', domains, defaultForDomains: ['a.example.com'] },
      { code: 'no', language: 'no', domains, defaultForDomains: [] },
      { code: 'fr', language: 'fr', domains, defaultForDomains: ['b.example.com'] }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ] as any as typeof DOMAIN_LOCALES
    const { router, ctx } = createDomainContext({
      strategy: 'prefix_except_default',
      host: 'a.example.com',
      locale: 'en',
      locales,
      defaultLocale: 'en'
    })

    await router.push('/about')
    expect(_switchLocalePath(ctx, 'en')).toBe('/about')
    expect(_switchLocalePath(ctx, 'no')).toBe('/no/about')
    // domain defaults of other hosts stay reachable through their prefixed paths
    expect(_switchLocalePath(ctx, 'fr')).toBe('/fr/about')
  })
})

describe('routing context with `compactRoutes`', () => {
  test('resolving a route for the default locale keeps the `locale` param of the given route', async () => {
    const locales = getNormalizedLocales([{ code: 'en', language: 'en' }, { code: 'ja', language: 'ja' }])
    const localized = localizeRoutes([{ path: '/about', name: 'about' }] as LocalizableRoute[], {
      ...routingOptions,
      strategy: 'prefix_except_default',
      compactRoutes: true,
      locales
    })
    const router = createRouter({ routes: localized as any, history: createMemoryHistory() })
    const ctx = createRoutingContext({
      router,
      defaultLocale: DEFAULT_LOCALE,
      configuredDefaultLocale: DEFAULT_LOCALE,
      strategy: 'prefix_except_default',
      routing: true,
      domains: false,
      trailingSlash: false,
      strictSeo: false,
      compactRoutes: true,
      getLocale: () => 'ja',
      getLocales: () => locales,
      getBaseUrl: () => 'http://localhost',
      getCanonicalBaseUrl: () => 'http://localhost',
      getHost: () => 'localhost'
    })

    await router.push('/ja/about')
    // the params object is shared with the current route, `<NuxtPage>` keys the page by them
    const route = router.currentRoute.value

    expect(_localePath(ctx, route, 'en')).toBe('/about')
    expect(route.params).toEqual({ locale: 'ja' })
  })
})

describe('routing context with a catch-all route', () => {
  test.each([
    { trailingSlash: true, en: '/posts/first/', ja: '/ja/posts/first/' },
    { trailingSlash: false, en: '/posts/first', ja: '/ja/posts/first' }
  ])('(#4135) the trailing slash of the visited path gives way to `trailingSlash: $trailingSlash`', async ({ trailingSlash, en, ja }) => {
    const locales = getNormalizedLocales([{ code: 'en', language: 'en' }, { code: 'ja', language: 'ja' }])
    const localized = localizeRoutes([{ path: '/:slug(.*)*', name: 'slug' }] as LocalizableRoute[], {
      ...routingOptions,
      strategy: 'prefix_except_default',
      trailingSlash,
      locales
    })
    const router = createRouter({ routes: localized as any, history: createMemoryHistory() })
    const ctx = createRoutingContext({
      router,
      defaultLocale: DEFAULT_LOCALE,
      configuredDefaultLocale: DEFAULT_LOCALE,
      strategy: 'prefix_except_default',
      routing: true,
      domains: false,
      trailingSlash,
      strictSeo: false,
      compactRoutes: false,
      getLocale: () => 'en',
      getLocales: () => locales,
      getBaseUrl: () => 'http://localhost',
      getCanonicalBaseUrl: () => 'http://localhost',
      getHost: () => 'localhost'
    })

    await router.push('/ja/posts/first/')
    const route = router.currentRoute.value

    expect(_switchLocalePath(ctx, 'en')).toBe(en)
    expect(_switchLocalePath(ctx, 'ja')).toBe(ja)
    expect(_localePath(ctx, '/posts/first/', 'ja')).toBe(ja)
    // the params are shared with the current route, the page reads the segments as matched
    expect(route.params).toEqual({ slug: ['posts', 'first', ''] })

    await router.push('/posts/first')
    expect(_switchLocalePath(ctx, 'ja')).toBe(ja)
  })
})

describe('routing context with unlocalized routes', () => {
  test.each([
    { trailingSlash: true, about: '/about/', post: '/posts/first/' },
    { trailingSlash: false, about: '/about', post: '/posts/first' }
  ])('(#3892) `no_prefix` paths follow `trailingSlash: $trailingSlash`', async ({ trailingSlash, about, post }) => {
    const locales = getNormalizedLocales([{ code: 'en', language: 'en' }, { code: 'ja', language: 'ja' }])
    const routes = localizeRoutes(
      [{ path: '/about', name: 'about' }, { path: '/posts/:slug()', name: 'posts-slug' }] as LocalizableRoute[],
      { ...routingOptions, strategy: 'no_prefix', trailingSlash, locales }
    )
    const router = createRouter({ routes: routes as any, history: createMemoryHistory() })
    const ctx = createRoutingContext({
      router,
      defaultLocale: DEFAULT_LOCALE,
      configuredDefaultLocale: DEFAULT_LOCALE,
      strategy: 'no_prefix',
      routing: false,
      domains: false,
      trailingSlash,
      strictSeo: false,
      compactRoutes: false,
      getLocale: () => 'en',
      getLocales: () => locales,
      getBaseUrl: () => 'http://localhost',
      getCanonicalBaseUrl: () => 'http://localhost',
      getHost: () => 'localhost'
    })

    await router.push('/posts/first')

    // the canonical link resolves through `switchLocalePath`
    expect(_switchLocalePath(ctx, 'en')).toBe(post)
    expect(_localePath(ctx, { name: 'about' })).toBe(about)
    expect(_localePath(ctx, '/about')).toBe(about)
  })
})
