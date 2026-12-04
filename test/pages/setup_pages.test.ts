import { resolve } from 'node:path'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { setupPages } from '../../src/pages'
import { logger } from '../../src/utils'
import { getNormalizedLocales } from './utils'

import type { Nuxt, NuxtPage } from '@nuxt/schema'
import type { I18nNuxtContext } from '../../src/context'
import type { NuxtI18nOptions } from '../../src/types'

type NuxtHookCallback = (...args: unknown[]) => unknown | Promise<unknown>

const kitMocks = vi.hoisted(() => {
  const templates: Array<{ filename?: string, getContents?: () => string }> = []
  return {
    templates,
    addTemplate: vi.fn((template: { filename?: string, getContents?: () => string }) => {
      templates.push(template)
      return template
    }),
    updateTemplates: vi.fn(),
  }
})

vi.mock('@nuxt/kit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nuxt/kit')>()
  return {
    ...actual,
    addTemplate: kitMocks.addTemplate,
    updateTemplates: kitMocks.updateTemplates,
  }
})

function createNuxt() {
  const hooks = new Map<string, NuxtHookCallback>()
  const nuxt = {
    options: {
      ssr: false,
      nitro: { static: false },
      experimental: {
        typedPages: false,
        extraPageMetaExtractionKeys: [],
      },
      _layers: [
        {
          config: {
            rootDir: '/project',
            srcDir: '',
            dir: { pages: 'pages' },
          },
        },
      ],
    },
    hook: vi.fn((name: string, callback: NuxtHookCallback) => {
      hooks.set(name, callback)
    }),
    apps: { default: { pages: [] } },
  } as unknown as Nuxt

  return { nuxt, hooks }
}

function createI18nContext(strategy: NuxtI18nOptions['strategy']): I18nNuxtContext {
  const normalizedLocales = getNormalizedLocales(['en', 'fr'])
  return {
    localeCodes: ['en', 'fr'],
    normalizedLocales,
    options: {
      customRoutes: 'config',
      defaultLocale: 'en',
      defaultLocaleRouteNameSuffix: 'default',
      experimental: {},
      locales: normalizedLocales,
      pages: {},
      routesNameSeparator: '___',
      strategy,
      trailingSlash: false,
    },
  } as I18nNuxtContext
}

describe('setupPages', () => {
  beforeEach(() => {
    kitMocks.templates.length = 0
    kitMocks.addTemplate.mockClear()
    kitMocks.updateTemplates.mockClear()
  })

  it('does not emit pathToI18nConfig entries when no_prefix does not localize routes', async () => {
    const { nuxt, hooks } = createNuxt()
    await setupPages(createI18nContext('no_prefix'), nuxt)

    const pages: NuxtPage[] = [
      { path: '/', name: 'index', file: '/project/pages/index.vue' },
      { path: '/about', name: 'about', file: '/project/pages/about.vue' },
    ]
    await hooks.get('pages:extend')?.(pages)

    const resourcesTemplate = kitMocks.templates.find(template => template.filename === 'i18n-route-resources.mjs')
    expect(resourcesTemplate?.getContents?.()).toContain('export const pathToI18nConfig = {};')
  })

  it('warns once per route about custom paths ignored when no_prefix does not localize routes (#3598)', async () => {
    const { nuxt, hooks } = createNuxt()
    const context = createI18nContext('no_prefix')
    context.options.pages = {
      'about': { fr: '/a-propos' },
      'blog/article': { fr: '/blog/article-fr' },
      'contact': { fr: '/contactez-nous' },
    }
    await setupPages(context, nuxt)

    const pages: NuxtPage[] = [
      { path: '/', name: 'index', file: '/project/pages/index.vue' },
      { path: '/about', name: 'about', file: '/project/pages/about.vue' },
      {
        path: '/blog',
        name: 'blog',
        file: '/project/pages/blog.vue',
        children: [{ path: 'article', name: 'blog-article', file: '/project/pages/blog/article.vue' }],
      },
      {
        path: '/installed',
        name: 'installed',
        file: '/project/node_modules/some-module/pages/installed.vue',
        meta: { i18n: { paths: { fr: '/installe' } } },
      },
    ]
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
    await hooks.get('pages:extend')?.(pages)
    await hooks.get('pages:extend')?.(pages)

    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Custom paths are ignored for `/about`, `/blog/article` -'))

    pages.push({ path: '/contact', name: 'contact', file: '/project/pages/contact.vue' })
    await hooks.get('pages:extend')?.(pages)

    expect(warn).toHaveBeenCalledTimes(2)
    expect(warn).toHaveBeenLastCalledWith(expect.stringContaining('Custom paths are ignored for `/contact` -'))
    warn.mockRestore()
    expect(pages.map(page => page.path)).toEqual(['/', '/about', '/blog', '/installed', '/contact'])
  })

  it('localizes pages added with an aliased file path (#4164)', async () => {
    const { nuxt, hooks } = createNuxt()
    nuxt.options.alias = { '~': resolve(__dirname, '../fixtures/custom_route/simple') }
    const context = createI18nContext('prefix_except_default')
    context.options.customRoutes = 'page'
    await setupPages(context, nuxt)

    const pages: NuxtPage[] = [
      { path: '/about', name: 'about', file: '~/pages/about.vue' },
    ]
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await hooks.get('pages:extend')?.(pages)

    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining("Couldn't read component data"))
    warn.mockRestore()
    expect(pages.map(page => page.path)).toEqual(expect.arrayContaining(['/about-us', '/fr/a-propos']))
    expect(pages.every(page => page.file === '~/pages/about.vue')).toBe(true)
  })
})
