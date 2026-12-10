import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import { createMockOptionsResolver, createTestConfig, getNormalizedLocales, getNuxtOptions } from './utils'
import { localizeRoutes, shouldLocalizeRoutes } from '../../src/routing'
import { resolveDomainRoutes, setupMultiDomainLocales } from '../../src/runtime/routing/domain'
import type { NuxtPage } from '@nuxt/schema'
import type { RouteRecordRaw, Router } from 'vue-router'
import type { LocaleObject } from '../../src/types'
import { LocalizableRoute } from '../../src/kit/gen'

const nuxtOptions = getNuxtOptions({})
nuxtOptions.locales = nuxtOptions.locales?.filter(x => (x as LocaleObject).code !== 'fr') as LocaleObject[]
delete nuxtOptions.defaultLocale
describe('localizeRoutes', function () {
  describe('basic', function () {
    it('should be localized routing', function () {
      const routes: NuxtPage[] = [
        {
          path: '/',
          name: 'home'
        },
        {
          path: '/about',
          name: 'about'
        }
      ]
      const locales = getNormalizedLocales(['en', 'ja'])
      const localizedRoutes = localizeRoutes(routes as LocalizableRoute[], { ...nuxtOptions, locales })

      expect(localizedRoutes).toMatchSnapshot()
      expect(localizedRoutes.length).to.equal(4)
      locales.forEach(locale => {
        routes.forEach(route => {
          expect(localizedRoutes).to.deep.include({
            path: `/${locale.code}${route.path === '/' ? '' : route.path}`,
            name: `${route.name}${nuxtOptions.routesNameSeparator}${locale.code}`
          })
        })
      })
    })
  })

  describe('has children', function () {
    it('should be localized routing', function () {
      const routes: NuxtPage[] = [
        {
          path: '/user/:id',
          name: 'user',
          children: [
            {
              path: 'profile',
              name: 'user-profile'
            },
            {
              path: 'posts',
              name: 'user-posts'
            }
          ]
        }
      ]
      const children: NuxtPage[] = routes[0].children as NuxtPage[]

      const locales = getNormalizedLocales(['en', 'ja'])
      const localizedRoutes = localizeRoutes(routes as LocalizableRoute[], { ...nuxtOptions, locales })

      expect(localizedRoutes).toMatchSnapshot()
      expect(localizedRoutes.length).to.equal(2)
      locales.forEach(locale => {
        routes.forEach(route => {
          expect(localizedRoutes).to.deep.include({
            path: `/${locale.code}${route.path === '/' ? '' : route.path}`,
            name: `${route.name}${nuxtOptions.routesNameSeparator}${locale.code}`,
            children: children.map(child => ({
              path: child.path,
              name: `${child.name}${nuxtOptions.routesNameSeparator}${locale.code}`
            }))
          })
        })
      })
    })
  })

  describe('trailing slash', function () {
    it('should be localized routing', function () {
      const routes: NuxtPage[] = [
        {
          path: '/',
          name: 'home'
        },
        {
          path: '/about',
          name: 'about'
        }
      ]
      const locales = getNormalizedLocales(['en', 'ja'])
      const localizedRoutes = localizeRoutes(routes as LocalizableRoute[], {
        ...nuxtOptions,
        locales,
        trailingSlash: true
      })

      expect(localizedRoutes).toMatchSnapshot()
      expect(localizedRoutes.length).to.equal(4)
      locales.forEach(locale => {
        routes.forEach(route => {
          expect(localizedRoutes).to.deep.include({
            path: `/${locale.code}${route.path === '/' ? '' : route.path}/`,
            name: `${route.name}${nuxtOptions.routesNameSeparator}${locale.code}`
          })
        })
      })
    })
  })

  describe('route name separator', function () {
    it('should be localized routing', function () {
      const routes: NuxtPage[] = [
        {
          path: '/',
          name: 'home'
        },
        {
          path: '/about',
          name: 'about'
        }
      ]
      const locales = getNormalizedLocales(['en', 'ja'])
      const localizedRoutes = localizeRoutes(routes as LocalizableRoute[], {
        ...nuxtOptions,
        locales,
        routesNameSeparator: '__'
      })

      expect(localizedRoutes).toMatchSnapshot()
      expect(localizedRoutes.length).to.equal(4)
      locales.forEach(locale => {
        routes.forEach(route => {
          expect(localizedRoutes).to.deep.include({
            path: `/${locale.code}${route.path === '/' ? '' : route.path}`,
            name: `${route.name}${'__'}${locale.code}`
          })
        })
      })
    })
  })

  describe('strategy: "prefix_and_default"', function () {
    it('should be localized routing', function () {
      const routes: NuxtPage[] = [
        {
          path: '/',
          name: 'home'
        },
        {
          path: '/about',
          name: 'about'
        },
        {
          path: '/user/:id',
          name: 'user',
          children: [
            {
              path: 'profile',
              name: 'user-profile'
            },
            {
              path: 'posts',
              name: 'user-posts'
            }
          ]
        }
      ]

      const localizedRoutes = localizeRoutes(routes as LocalizableRoute[], {
        ...nuxtOptions,
        defaultLocale: 'en',
        strategy: 'prefix_and_default',
        locales: getNormalizedLocales(['en', 'ja'])
      })

      expect(localizedRoutes).toMatchSnapshot()
    })
  })

  // low confidence test
  describe('strategy: "prefix_and_default" + multiDomainLocales', function () {
    it('should be localized routing', function () {
      const routes: NuxtPage[] = [
        {
          path: '/',
          name: 'home'
        },
        {
          path: '/about',
          name: 'about'
        },
        {
          path: '/user/:id',
          name: 'user',
          children: [
            {
              path: 'profile',
              name: 'user-profile'
            },
            {
              path: 'posts',
              name: 'user-posts'
            }
          ]
        }
      ]

      const localizedRoutes = localizeRoutes(routes as LocalizableRoute[], {
        ...nuxtOptions,
        defaultLocale: 'en',
        strategy: 'prefix_except_default',
        multiDomainLocales: true,
        locales: getNormalizedLocales([
          { code: 'en', iso: 'en-US', domainDefault: true },
          { code: 'ja', iso: 'ja-JP' }
        ])
      })

      const router = createRouter({ routes: localizedRoutes as any, history: createMemoryHistory() })
      expect(router.getRoutes().map(x => ({ name: x.name, path: x.path, children: x.children }))).toMatchSnapshot()

      const domainRouter = createRouter({ routes: resolveDomainRoutes(localizedRoutes as any, 'en', 'prefix_except_default'), history: createMemoryHistory() })
      expect(domainRouter.getRoutes().map(x => ({ name: x.name, path: x.path, children: x.children }))).toMatchSnapshot()
    })
  })

  describe('strategy: "prefix_except_default" + differentDomains', function () {
    it('generates unprefixed routes for domain default locales in both option shapes', function () {
      const routes: NuxtPage[] = [{ path: '/about', name: 'about' }]

      const localizedRoutes = localizeRoutes(routes as LocalizableRoute[], {
        ...nuxtOptions,
        defaultLocale: 'en',
        strategy: 'prefix_except_default',
        differentDomains: true,
        locales: getNormalizedLocales([
          { code: 'en', domain: 'en.example.com' },
          { code: 'ja', domain: 'ja.example.com' },
          // unnormalized single-domain form
          { code: 'fr', domain: 'fr.example.com', domainDefault: true },
          // multi-domain form
          { code: 'nl', domains: ['nl.example.com'], defaultForDomains: ['nl.example.com'] }
        ])
      })

      const paths = Object.fromEntries(localizedRoutes.map(x => [x.name, x.path]))
      // every locale is prefixed, `defaultLocale` is not the default on every domain
      expect(paths['about___en']).toBe('/en/about')
      expect(paths['about___ja']).toBe('/ja/about')
      // domain defaults are prefixed with an unprefixed `___default` variant
      expect(paths['about___fr']).toBe('/fr/about')
      expect(paths['about___fr___default']).toBe('/about')
      expect(paths['about___nl']).toBe('/nl/about')
      expect(paths['about___nl___default']).toBe('/about')

      // the host route table unprefixes the domain's default locale
      const router = createRouter({ routes: resolveDomainRoutes(localizedRoutes as any, 'fr', 'prefix_except_default'), history: createMemoryHistory() })
      const domainPaths = Object.fromEntries(router.getRoutes().map(x => [x.name, x.path]))
      expect(domainPaths['about___fr']).toBe('/about')
      expect(domainPaths['about___nl']).toBe('/nl/about')
      expect(domainPaths['about___fr___default']).toBeUndefined()
      expect(domainPaths['about___nl___default']).toBeUndefined()
      // `en` keeps its prefix here, it is only unprefixed on the domains it is the default for
      expect(domainPaths['about___en']).toBe('/en/about')
    })

    it('unprefixes the domain default without breaking nested routes', function () {
      const routes: NuxtPage[] = [
        { path: '/', name: 'home' },
        { path: '/user/:id', name: 'user', children: [{ path: 'profile', name: 'user-profile' }] }
      ]

      const localizedRoutes = localizeRoutes(routes as LocalizableRoute[], {
        ...nuxtOptions,
        defaultLocale: 'en',
        strategy: 'prefix_except_default',
        differentDomains: true,
        locales: getNormalizedLocales([
          { code: 'en', domain: 'en.example.com' },
          { code: 'fr', domain: 'fr.example.com', defaultForDomains: ['fr.example.com'] }
        ])
      })

      const router = createRouter({ routes: resolveDomainRoutes(localizedRoutes as any, 'fr', 'prefix_except_default'), history: createMemoryHistory() })

      expect(router.resolve('/').name).toBe('home___fr')
      expect(router.resolve('/en').name).toBe('home___en')
      // the re-added child is registered under its parent, not as a route of its own
      const profile = router.resolve('/user/1/profile')
      expect(profile.name).toBe('user-profile___fr')
      expect(profile.matched.map(x => x.name)).toEqual(['user___fr', 'user-profile___fr'])
      expect(router.resolve('/en/user/1/profile').name).toBe('user-profile___en')
    })

    describe('host route table', function () {
      const localizedRoutes = localizeRoutes([
        { path: '/', name: 'home' },
        { path: '/user/:id', name: 'user', children: [{ path: 'profile', name: 'user-profile' }] }
      ] as LocalizableRoute[], {
        ...nuxtOptions,
        defaultLocale: 'en',
        strategy: 'prefix_except_default',
        differentDomains: true,
        locales: getNormalizedLocales([
          { code: 'en', domain: 'en.example.com' },
          { code: 'fr', domain: 'fr.example.com', defaultForDomains: ['fr.example.com'] }
        ])
      }) as any[]

      it('returns the same table for the same routes and locale', function () {
        const table = resolveDomainRoutes(localizedRoutes, 'fr', 'prefix_except_default')
        expect(resolveDomainRoutes(localizedRoutes, 'fr', 'prefix_except_default')).toBe(table)
        expect(resolveDomainRoutes(localizedRoutes, 'en', 'prefix_except_default')).not.toBe(table)
      })

      it('does not mutate a router created from the host table', function () {
        const router = createRouter({ routes: resolveDomainRoutes(localizedRoutes, 'fr', 'prefix_except_default'), history: createMemoryHistory() })
        const addRoute = vi.spyOn(router, 'addRoute')
        const removeRoute = vi.spyOn(router, 'removeRoute')
        const clearRoutes = vi.spyOn(router, 'clearRoutes')

        setupMultiDomainLocales('fr', 'prefix_except_default', router)

        expect(addRoute).not.toHaveBeenCalled()
        expect(removeRoute).not.toHaveBeenCalled()
        expect(clearRoutes).not.toHaveBeenCalled()
        expect(router.resolve('/user/1/profile').matched.map(x => x.name)).toEqual(['user___fr', 'user-profile___fr'])
      })

      it('keeps nested routes under their parent with trailing slashes', function () {
        const localized = localizeRoutes([
          { path: '/user/:id', name: 'user', children: [{ path: 'profile', name: 'user-profile' }] }
        ] as LocalizableRoute[], {
          ...nuxtOptions,
          defaultLocale: 'en',
          strategy: 'prefix_except_default',
          trailingSlash: true,
          differentDomains: true,
          locales: getNormalizedLocales([
            { code: 'en', domain: 'en.example.com' },
            { code: 'fr', domain: 'fr.example.com', defaultForDomains: ['fr.example.com'] }
          ])
        }) as any[]

        const router = createRouter({ routes: resolveDomainRoutes(localized, 'fr', 'prefix_except_default'), history: createMemoryHistory() })
        expect(router.resolve('/user/1/profile/').matched.map(x => x.name)).toEqual(['user___fr', 'user-profile___fr'])
      })

      it('unprefixes the aliases of the domain default', function () {
        const localized = localizeRoutes([{ path: '/about', name: 'about', alias: ['/a'] }] as LocalizableRoute[], {
          ...nuxtOptions,
          defaultLocale: 'en',
          strategy: 'prefix_except_default',
          differentDomains: true,
          locales: getNormalizedLocales([
            { code: 'en', domain: 'en.example.com' },
            { code: 'fr', domain: 'fr.example.com', defaultForDomains: ['fr.example.com'] }
          ])
        }) as any[]

        const rebuilt = createRouter({ routes: localized, history: createMemoryHistory() })
        setupMultiDomainLocales('fr', 'prefix_except_default', rebuilt)

        for (const router of [createRouter({ routes: resolveDomainRoutes(localized, 'fr', 'prefix_except_default'), history: createMemoryHistory() }), rebuilt]) {
          expect(router.resolve('/about').name).toBe('about___fr')
          expect(router.resolve('/a').name).toBe('about___fr')
          expect(router.resolve('/en/a').name).toBe('about___en')
          expect(router.resolve('/fr/a').matched).toEqual([])
        }
      })

      it.each(['table', 'fallback'])('unprefixes absolute descendants and aliases in the %s without changing the source', (mode) => {
        const routes: RouteRecordRaw[] = [{
          name: 'group___fr', path: '/fr/group', component: {},
          children: [{
            name: 'child___fr', path: '/fr/elsewhere', alias: ['/fr/alias', '/french-alias'], component: {},
            children: [
              { name: 'relative___fr', path: 'relative', component: {} },
              { name: 'deep___fr', path: '/fr/deep', alias: '/fr/deep-alias', component: {} },
              { name: 'french___fr', path: '/french', component: {} },
            ],
          }],
        }]
        const original = structuredClone(routes)
        const router = createRouter({
          routes: mode === 'table' ? resolveDomainRoutes(routes, 'fr', 'prefix_except_default') : routes,
          history: createMemoryHistory(),
        })
        if (mode === 'fallback') { setupMultiDomainLocales('fr', 'prefix_except_default', router) }

        for (const path of ['/elsewhere', '/alias', '/french-alias']) {
          expect(router.resolve(path).matched.map(r => r.name)).toEqual(['group___fr', 'child___fr'])
        }
        for (const path of ['/deep', '/deep-alias']) {
          expect(router.resolve(path).matched.map(r => r.name)).toEqual(['group___fr', 'child___fr', 'deep___fr'])
        }
        expect(router.resolve('/elsewhere/relative').name).toBe('relative___fr')
        expect(router.resolve('/french').name).toBe('french___fr')
        for (const path of ['/fr/elsewhere', '/fr/alias', '/fr/deep', '/fr/deep-alias', '/ench']) {
          expect(router.resolve(path).matched).toEqual([])
        }
        expect(routes).toEqual(original)
      })

      it.each(['table', 'fallback'])('preserves absolute descendants with i18n disabled in the %s without changing the source', (mode) => {
        const routes: RouteRecordRaw[] = [{
          name: 'group___fr', path: '/fr/group', component: {},
          children: [
            {
              name: 'legal', path: '/fr/legal', alias: '/fr/terms', meta: { i18n: false }, component: {},
              children: [{ name: 'privacy', path: '/fr/legal/privacy', component: {} }],
            },
            { name: 'help___fr', path: '/fr/help', component: {} },
          ],
        }]
        const original = structuredClone(routes)
        const router = createRouter({
          routes: mode === 'table' ? resolveDomainRoutes(routes, 'fr', 'prefix_except_default') : routes,
          history: createMemoryHistory(),
        })
        if (mode === 'fallback') { setupMultiDomainLocales('fr', 'prefix_except_default', router) }

        for (const path of ['/fr/legal', '/fr/terms']) {
          expect(router.resolve(path).matched.map(r => r.name)).toEqual(['group___fr', 'legal'])
        }
        expect(router.resolve('/fr/legal/privacy').matched.map(r => r.name)).toEqual(['group___fr', 'legal', 'privacy'])
        expect(router.resolve('/help').matched.map(r => r.name)).toEqual(['group___fr', 'help___fr'])

        const paths = router.getRoutes().map(r => r.path)
        for (const path of ['/legal', '/terms', '/legal/privacy', '/fr/help']) {
          expect(paths).not.toContain(path)
        }
        expect(routes).toEqual(original)
      })

      it('matches locale codes containing regex metacharacters literally', () => {
        const routes: RouteRecordRaw[] = [{ name: 'page___fr.ca', path: '/fr.ca/page', alias: '/frXca/page', component: {} }]
        expect(resolveDomainRoutes(routes, 'fr.ca', 'prefix_except_default')[0]).toMatchObject({
          path: '/page', alias: '/frXca/page',
        })
      })

      it('rebuilds a router created from other routes', function () {
        const router = createRouter({ routes: localizedRoutes, history: createMemoryHistory() })
        setupMultiDomainLocales('fr', 'prefix_except_default', router)

        const table = createRouter({ routes: resolveDomainRoutes(localizedRoutes, 'fr', 'prefix_except_default'), history: createMemoryHistory() })
        for (const path of ['/', '/fr', '/en', '/user/1/profile', '/fr/user/1/profile', '/en/user/1/profile']) {
          expect(router.resolve(path).matched.map(x => x.name)).toEqual(table.resolve(path).matched.map(x => x.name))
        }
      })

      it('keeps the routes an app added, replaced or removed', function () {
        const router = createRouter({ routes: localizedRoutes, history: createMemoryHistory() })
        router.addRoute({ path: '/health', name: 'health', component: {} })
        router.addRoute({ path: '/fr', name: 'home___fr', component: {}, meta: { replaced: true } })
        router.removeRoute('user___fr')
        setupMultiDomainLocales('fr', 'prefix_except_default', router)

        expect(router.resolve('/health').name).toBe('health')
        expect(router.resolve('/').name).toBe('home___fr')
        expect(router.resolve('/').meta.replaced).toBe(true)
        expect(router.hasRoute('user___fr')).toBe(false)
        expect(router.hasRoute('user-profile___fr')).toBe(false)
      })

      it('leaves the built-in router of an app without pages alone', function () {
        const router = { options: {}, getRoutes: () => [] } as unknown as Router
        expect(() => setupMultiDomainLocales('fr', 'prefix_except_default', router)).not.toThrow()
      })

      // a page with an index child, the parent route has no name
      it('unprefixes a parent without a name', function () {
        const localized = localizeRoutes([
          { path: '/group', children: [{ path: '', name: 'group' }, { path: 'item', name: 'group-item' }] }
        ] as LocalizableRoute[], {
          ...nuxtOptions,
          defaultLocale: 'en',
          strategy: 'prefix_except_default',
          differentDomains: true,
          locales: getNormalizedLocales([
            { code: 'en', domain: 'en.example.com' },
            { code: 'fr', domain: 'fr.example.com', defaultForDomains: ['fr.example.com'] }
          ])
        }) as any[]

        const router = createRouter({ routes: resolveDomainRoutes(localized, 'fr', 'prefix_except_default'), history: createMemoryHistory() })
        const matched = (path: string) => router.resolve(path).matched.map(x => x.path)

        expect(router.resolve('/group').name).toBe('group___fr')
        expect(router.resolve('/group/item').name).toBe('group-item___fr')
        expect(matched('/group/item')).toEqual(['/group', '/group/item'])
        expect(router.resolve('/en/group/item').name).toBe('group-item___en')
        expect(matched('/fr/group')).toEqual([])
        expect(matched('/fr/group/item')).toEqual([])
      })
    })

    it('keeps the configured trailing slash when unprefixing', function () {
      const routes: NuxtPage[] = [{ path: '/', name: 'home' }, { path: '/about', name: 'about' }]

      const localizedRoutes = localizeRoutes(routes as LocalizableRoute[], {
        ...nuxtOptions,
        defaultLocale: 'en',
        strategy: 'prefix_except_default',
        trailingSlash: true,
        differentDomains: true,
        locales: getNormalizedLocales([
          { code: 'en', domain: 'en.example.com' },
          { code: 'fr', domain: 'fr.example.com', defaultForDomains: ['fr.example.com'] }
        ])
      })

      const router = createRouter({ routes: resolveDomainRoutes(localizedRoutes as any, 'fr', 'prefix_except_default'), history: createMemoryHistory() })
      const domainPaths = Object.fromEntries(router.getRoutes().map(x => [x.name, x.path]))
      expect(domainPaths['home___fr']).toBe('/')
      expect(domainPaths['home___en']).toBe('/en/')
      expect(domainPaths['about___en']).toBe('/en/about/')
    })

    it('localizes the children of a domain default\'s unprefixed variant', function () {
      const routes: NuxtPage[] = [
        { path: '/user/:id', name: 'user', children: [{ path: 'profile', name: 'user-profile' }] }
      ]

      const localizedRoutes = localizeRoutes(routes as LocalizableRoute[], {
        ...nuxtOptions,
        defaultLocale: 'en',
        strategy: 'prefix_except_default',
        differentDomains: true,
        locales: getNormalizedLocales([
          { code: 'en', domain: 'en.example.com' },
          { code: 'fr', domain: 'fr.example.com', defaultForDomains: ['fr.example.com'] }
        ])
      })

      const tree = localizedRoutes.find(r => r.name === 'user___fr___default')
      expect(tree?.children?.map(c => c.name)).toEqual(['user-profile___fr___default'])
    })
  })

  describe('shouldLocalizeRoutes', function () {
    it('rejects `no_prefix` with locales sharing a domain, in either option shape', function () {
      const err = vi.spyOn(console, 'error').mockImplementation(() => {})
      const shared = 'shared.example.com'

      expect(
        shouldLocalizeRoutes({
          ...nuxtOptions,
          strategy: 'no_prefix',
          differentDomains: true,
          locales: getNormalizedLocales([{ code: 'en', domain: shared }, { code: 'fr', domain: shared }])
        })
      ).toBe(false)

      expect(
        shouldLocalizeRoutes({
          ...nuxtOptions,
          strategy: 'no_prefix',
          differentDomains: true,
          locales: getNormalizedLocales([{ code: 'en', domains: [shared] }, { code: 'fr', domains: [shared] }])
        })
      ).toBe(false)

      expect(err).toHaveBeenCalledTimes(2)
      err.mockRestore()
    })

    it('allows one locale to serve several domains', function () {
      expect(
        shouldLocalizeRoutes({
          ...nuxtOptions,
          strategy: 'no_prefix',
          differentDomains: true,
          locales: getNormalizedLocales([{ code: 'en', domains: ['a.example.com', 'b.example.com'] }, { code: 'fr', domain: 'c.example.com' }])
        })
      ).toBe(true)
    })

    it('accepts `no_prefix` under `multiDomainLocales` when each locale has its own domain', function () {
      expect(
        shouldLocalizeRoutes({
          ...nuxtOptions,
          strategy: 'no_prefix',
          multiDomainLocales: true,
          locales: getNormalizedLocales([
            { code: 'en', domains: ['en.example.com'] },
            { code: 'fr', domains: ['fr.example.com'] }
          ])
        })
      ).toBe(true)
    })

    it('rejects `no_prefix` without domains, and without an option making the runtime use them', function () {
      const perLocaleDomains = getNormalizedLocales([
        { code: 'en', domains: ['en.example.com'] },
        { code: 'fr', domains: ['fr.example.com'] }
      ])
      // a plain `no_prefix` site keeps unlocalized routes
      expect(
        shouldLocalizeRoutes({ ...nuxtOptions, strategy: 'no_prefix', locales: getNormalizedLocales(['en', 'fr']) })
      ).toBe(false)
      // domains alone leave `__I18N_DOMAINS__` off, so nothing would resolve a locale from the host
      expect(shouldLocalizeRoutes({ ...nuxtOptions, strategy: 'no_prefix', locales: perLocaleDomains })).toBe(false)
      // a domain setup configuring no domains has nothing to localize by
      expect(
        shouldLocalizeRoutes({
          ...nuxtOptions,
          strategy: 'no_prefix',
          multiDomainLocales: true,
          locales: getNormalizedLocales(['en', 'fr'])
        })
      ).toBe(false)
    })
  })

  it('does not generate an unprefixed variant for `domainDefault` without a domain', function () {
    const localizedRoutes = localizeRoutes([{ path: '/about', name: 'about' }] as LocalizableRoute[], {
      ...nuxtOptions,
      defaultLocale: '',
      strategy: 'prefix_except_default',
      differentDomains: true,
      locales: getNormalizedLocales([{ code: 'en', domainDefault: true }, { code: 'fr', domain: 'fr.example.com', domainDefault: true }])
    })

    const names = localizedRoutes.map(x => x.name)
    // `en` names no domain here, the host table unprefixes its routes on the domain set at runtime
    expect(names).toContain('about___fr___default')
    expect(names).not.toContain('about___en___default')
  })

  it('(#4190) generates an unprefixed variant for `domainDefault` without a domain to serve both paths', function () {
    const localizedRoutes = localizeRoutes([{ path: '/about', name: 'about' }] as LocalizableRoute[], {
      ...nuxtOptions,
      defaultLocale: '',
      strategy: 'prefix_and_default',
      differentDomains: true,
      locales: getNormalizedLocales([{ code: 'en', domainDefault: true }, { code: 'fr' }])
    })

    const paths = Object.fromEntries(localizedRoutes.map(x => [x.name, x.path]))
    expect(paths['about___en___default']).toBe('/about')
    expect(paths['about___en']).toBe('/en/about')
    expect(paths['about___fr___default']).toBeUndefined()
  })

  describe('strategy: "prefix_and_default" + differentDomains', function () {
    it('only generates an unprefixed variant for domain defaults, not for `defaultLocale`', function () {
      const routes: NuxtPage[] = [{ path: '/about', name: 'about' }]

      const localizedRoutes = localizeRoutes(routes as LocalizableRoute[], {
        ...nuxtOptions,
        defaultLocale: 'en',
        strategy: 'prefix_and_default',
        differentDomains: true,
        locales: getNormalizedLocales([
          { code: 'en', domain: 'en.example.com' },
          { code: 'fr', domain: 'fr.example.com', defaultForDomains: ['fr.example.com'] }
        ])
      })

      const paths = Object.fromEntries(localizedRoutes.map(x => [x.name, x.path]))
      expect(paths['about___en']).toBe('/en/about')
      expect(paths['about___en___default']).toBeUndefined()
      expect(paths['about___fr']).toBe('/fr/about')
      expect(paths['about___fr___default']).toBe('/about')

      const router = createRouter({ routes: resolveDomainRoutes(localizedRoutes as any, 'fr', 'prefix_and_default'), history: createMemoryHistory() })
      const domainPaths = Object.fromEntries(router.getRoutes().map(x => [x.name, x.path]))
      // the host default keeps both variants, `prefix_and_default` serves it either way
      expect(domainPaths['about___fr___default']).toBe('/about')
      expect(domainPaths['about___fr']).toBe('/fr/about')
      expect(domainPaths['about___en']).toBe('/en/about')
      expect(domainPaths['about___en___default']).toBeUndefined()
    })

    it('unprefixes the fallback default locale on a host matching no configured domain', function () {
      const routes: NuxtPage[] = [{ path: '/about', name: 'about' }]

      const localizedRoutes = localizeRoutes(routes as LocalizableRoute[], {
        ...nuxtOptions,
        defaultLocale: 'en',
        strategy: 'prefix_and_default',
        multiDomainLocales: true,
        locales: getNormalizedLocales([
          // `en` is served everywhere but is the default for no domain
          { code: 'en', domains: ['a.example.com', 'b.example.com'] },
          { code: 'fr', domains: ['a.example.com'], defaultForDomains: ['a.example.com'] }
        ])
      })

      // an unmatched host falls back to the configured `defaultLocale`, which has no variant to keep
      const router = createRouter({ routes: resolveDomainRoutes(localizedRoutes as any, 'en', 'prefix_and_default'), history: createMemoryHistory() })
      const domainPaths = Object.fromEntries(router.getRoutes().map(x => [x.name, x.path]))
      expect(domainPaths['about___en']).toBe('/about')
      expect(domainPaths['about___fr___default']).toBeUndefined()
    })
  })

  describe('strategy: "prefix_except_default"', function () {
    it('should be localized routing', function () {
      const routes: NuxtPage[] = [
        {
          path: '/',
          name: 'home'
        },
        {
          path: '/about',
          name: 'about'
        }
      ]
      const localeCodes = ['en', 'ja']
      const localizedRoutes = localizeRoutes(routes as LocalizableRoute[], {
        ...nuxtOptions,
        defaultLocale: 'en',
        strategy: 'prefix_except_default',
        locales: getNormalizedLocales(localeCodes)
      })

      expect(localizedRoutes).toMatchSnapshot()
    })
  })

  describe('strategy: "prefix"', function () {
    it('should be localized routing', function () {
      const routes: NuxtPage[] = [
        {
          path: '/',
          name: 'home'
        },
        {
          path: '/about',
          name: 'about'
        }
      ]
      const localizedRoutes = localizeRoutes(routes as LocalizableRoute[], {
        ...nuxtOptions,
        defaultLocale: 'en',
        strategy: 'prefix',
        locales: getNormalizedLocales(['en', 'ja']),
      })

      expect(localizedRoutes).toMatchSnapshot()
    })
  })

  describe('strategy: "no_prefix"', function () {
    it('should be localized routing', function () {
      const routes: NuxtPage[] = [
        {
          path: '/',
          name: 'home'
        },
        {
          path: '/about',
          name: 'about'
        }
      ]
      const localizedRoutes = localizeRoutes(routes as LocalizableRoute[], {
        ...nuxtOptions,
        defaultLocale: 'en',
        strategy: 'no_prefix',
        locales: getNormalizedLocales(['en', 'ja'])
      })

      expect(localizedRoutes).toMatchSnapshot()
    })

    it('(#4064) detects duplicate domains regardless of protocol', function () {
      const routes: NuxtPage[] = [{ path: '/', name: 'home' }]
      const localizedRoutes = localizeRoutes(routes as LocalizableRoute[], {
        ...nuxtOptions,
        defaultLocale: 'en',
        strategy: 'no_prefix',
        differentDomains: true,
        locales: getNormalizedLocales([
          { code: 'en', domain: 'https://example.com' },
          { code: 'ja', domain: 'example.com' }
        ])
      })

      // localization is skipped for multiple locales on the same domain
      expect(localizedRoutes).toEqual(routes)
    })

    it('(#3226) resolves a path locales share to the route of the host', function () {
      const localized = localizeRoutes([
        { path: '/about', name: 'about' },
        { path: '/contact', name: 'contact' },
        { path: '/bar', name: 'bar' },
        { path: '/foo', name: 'foo', children: [{ path: 'child', name: 'foo-child' }] }
      ] as LocalizableRoute[], {
        ...nuxtOptions,
        defaultLocale: 'en',
        strategy: 'no_prefix',
        differentDomains: true,
        locales: getNormalizedLocales([
          { code: 'en', domain: 'en.example.com' },
          { code: 'fr', domain: 'fr.example.com' }
        ]),
        optionsResolver: createMockOptionsResolver({
          about: { locales: ['en', 'fr'], paths: { fr: '/a-propos' } },
          contact: { locales: ['en', 'fr'], paths: { en: '/Contact' } },
          bar: { locales: ['en', 'fr'], paths: { en: '/shared' } },
          foo: { locales: ['en', 'fr'], paths: { fr: '/shared' } }
        })
      }) as any[]

      const rebuilt = createRouter({ routes: localized, history: createMemoryHistory() })
      setupMultiDomainLocales('fr', 'no_prefix', rebuilt)

      for (const router of [createRouter({ routes: resolveDomainRoutes(localized, 'fr', 'no_prefix'), history: createMemoryHistory() }), rebuilt]) {
        // paths are matched without case
        expect(router.resolve('/contact').name).toBe('contact___fr')
        // another page of another locale at the same path
        expect(router.resolve('/shared').name).toBe('foo___fr')
        expect(router.resolve('/shared/child').matched.map(x => x.name)).toEqual(['foo___fr', 'foo-child___fr'])
        // the routes of other locales stay to resolve links to their domain
        expect(router.resolve('/about').name).toBe('about___en')
        expect(router.resolve({ name: 'bar___en' }).path).toBe('/shared')
      }
    })
  })

  describe('Route options resolver: routing disable', () => {
    it('should be disabled routing', () => {
      const routes: NuxtPage[] = [
        {
          path: '/',
          name: 'home'
        },
        {
          path: '/about',
          name: 'about'
        }
      ]
      const localizedRoutes = localizeRoutes(routes as LocalizableRoute[], {
        ...nuxtOptions,
        locales: getNormalizedLocales(['en', 'ja']),
        optionsResolver: () => undefined
      })

      expect(localizedRoutes).toMatchSnapshot()
    })
  })

  describe('nested route locale narrowing', function () {
    /** Flattens a localized route tree into `{ name, path }` records, tracking the full nested path. */
    function flattenRoutes(routes: LocalizableRoute[], parentPath = ''): { name?: string, path: string }[] {
      const flat: { name?: string, path: string }[] = []
      for (const route of routes) {
        const path = parentPath + (route.path.startsWith('/') ? route.path : '/' + route.path)
        flat.push({ name: route.name, path })
        if (route.children?.length) {
          flat.push(...flattenRoutes(route.children, path))
        }
      }
      return flat
    }

    const blogRoutes: NuxtPage[] = [
      {
        path: '/blog',
        name: 'blog',
        children: [{ path: 'archive', name: 'blog-archive' }]
      }
    ]

    it('only mounts a locale-restricted child under its own locale tree', function () {
      const localizedRoutes = localizeRoutes(structuredClone(blogRoutes) as LocalizableRoute[], createTestConfig({
        locales: ['en', 'nl', 'de'],
        strategy: 'prefix_except_default',
        defaultLocale: 'en',
        optionsResolver: createMockOptionsResolver({
          'blog-archive': { locales: ['en'], paths: {} }
        })
      }))

      const flat = flattenRoutes(localizedRoutes)
      const paths = flat.map(x => x.path)

      expect(flat.filter(x => x.name === 'blog-archive___en')).toHaveLength(1)
      expect(paths).not.toContain('/nl/blog/archive')
      expect(paths).not.toContain('/de/blog/archive')
      // the parents themselves are unaffected by the child's restriction
      expect(paths).toContain('/nl/blog')
      expect(paths).toContain('/de/blog')
    })

    it('produces identical output whether the child locale list is explicit or falls back to the passed localeCodes', function () {
      const paths = { en: 'archive', nl: 'archief' }
      const sharedConfig = {
        locales: ['en', 'nl'],
        strategy: 'prefix_except_default' as const,
        defaultLocale: 'en'
      }

      // explicit locale list restating exactly the locales in scope for this config
      const explicit = localizeRoutes(structuredClone(blogRoutes) as LocalizableRoute[], createTestConfig({
        ...sharedConfig,
        optionsResolver: createMockOptionsResolver({
          'blog-archive': { locales: ['en', 'nl'], paths }
        })
      }))

      // no explicit locale list at all - the resolver falls back to whatever localeCodes it's called with,
      // as it would for a route that only sets custom paths without restricting locales
      const fallback = localizeRoutes(structuredClone(blogRoutes) as LocalizableRoute[], createTestConfig({
        ...sharedConfig,
        optionsResolver: (route, localeCodes) => ({
          locales: localeCodes,
          paths: route.name === 'blog-archive' ? paths : {}
        })
      }))

      expect(explicit).toEqual(fallback)
    })

    it('adds a single default route for a top-level route restricted to several locales', function () {
      const localizedRoutes = localizeRoutes([{ path: '/about', name: 'about' }], createTestConfig({
        locales: ['en', 'nl', 'de'],
        strategy: 'prefix_and_default',
        defaultLocale: 'en',
        optionsResolver: createMockOptionsResolver({
          about: { locales: ['en', 'nl'], paths: {} }
        })
      }))

      expect(localizedRoutes.map(x => [x.name, x.path])).toEqual([
        ['about___en___default', '/about'],
        ['about___en', '/en/about'],
        ['about___nl', '/nl/about']
      ])
    })

    describe.each(['prefix', 'prefix_except_default', 'prefix_and_default'] as const)(
      'strategy: "%s"',
      (strategy) => {
        it('keeps route names globally unique across the flattened tree', function () {
          const localizedRoutes = localizeRoutes(structuredClone(blogRoutes) as LocalizableRoute[], createTestConfig({
            locales: ['en', 'nl', 'de'],
            strategy,
            defaultLocale: 'en',
            optionsResolver: createMockOptionsResolver({
              'blog-archive': { locales: ['en'], paths: {} }
            })
          }))

          const names = flattenRoutes(localizedRoutes).map(x => x.name).filter(Boolean)
          const duplicates = names.filter((name, index) => names.indexOf(name) !== index)
          expect(duplicates).toEqual([])
        })
      }
    )
  })
})
