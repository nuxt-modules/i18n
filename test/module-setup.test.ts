import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { loadNuxt, resolveModule, runWithNuxtContext, useRuntimeConfig } from '@nuxt/kit'
import { join, normalize, resolve } from 'pathe'
import { describe, expect, onTestFinished, test, vi } from 'vitest'
import defu from 'defu'
import { createServer } from 'vite'
import VueI18nPlugin from '@intlify/unplugin-vue-i18n'
import { vueI18nCopyPlugin } from '../src/bundler'
import { DEFAULT_OPTIONS } from '../src/constants'
import { brokenImportsPlugin, createPathMatcher } from '../src/nitro'
import { prepareOptions } from '../src/prepare/options'
import { logger, resolveVueI18nPackages } from '../src/utils'

import type { NuxtConfig, NuxtHooks } from '@nuxt/schema'
import type { DetectBrowserLanguageOptions, LocaleObject, NuxtI18nOptions } from '../src/types'

const rootDir = resolve(process.cwd(), './test/fixtures/module-setup')

type RuntimeI18n = {
  locales: (string | LocaleObject)[]
  defaultLocale: string
  detectBrowserLanguage: DetectBrowserLanguageOptions | false
}

/**
 * Runs the module `setup()` and resolves its locale context without paying for the
 * client/server bundling of a full build.
 */
async function setupModule(configFile: string, overrides: NuxtConfig = {}) {
  const nuxt = await loadNuxt({ rootDir, configFile, dev: false, overrides: { pages: false, ...overrides } })

  try {
    const template = nuxt.options.build.templates.find(x => x.filename === 'i18n-options.mjs')
    // @ts-expect-error generated runtime config type
    const runtime = nuxt.options.runtimeConfig.public.i18n as RuntimeI18n
    return {
      runtime,
      // with environment variables applied, as the server resolves it
      resolved: runWithNuxtContext(nuxt, () => useRuntimeConfig()).public.i18n as RuntimeI18n,
      schemas: nuxt.options._runtimeConfigSchemas ?? [],
      languages: Object.fromEntries(runtime.locales.map(x => (typeof x === 'string' ? [x, undefined] : [x.code, x.language]))),
      // @ts-expect-error template context is unused by this template
      generated: String(await template!.getContents({}))
    }
  } finally {
    await nuxt.close()
  }
}

describe('empty options', () => {
  test('sets up with no configured locales', async () => {
    const { runtime, generated } = await setupModule('empty.config')

    expect(runtime.locales).toEqual([])
    expect(generated).toContain('export const localeCodes =  []')
  })

  test('discovers the layer `i18n.config` without an explicit `vueI18n` option', async () => {
    const { generated } = await setupModule('empty.config')

    expect(generated).toContain('config_i18n_46config_46ts')
  })
})

describe('inline module options', () => {
  test('merge with the `i18n` config key and `i18n:registerModule` locales', async () => {
    const { languages, runtime } = await setupModule('nuxt.config')

    expect(languages).toEqual({
      en: 'en-US', // inline module options
      ja: 'ja-JP', // `i18n` config key
      fr: 'fr-FR', // registered by another module
      nl: 'nl-NL'
    })
    // non-locale inline options reach the runtime too
    expect(runtime.defaultLocale).toEqual('en')
  })

  test('(#2617) every merged locale keeps its `language`, alternate links need it at runtime', async () => {
    const { languages } = await setupModule('nuxt.config')

    expect(Object.values(languages).every(Boolean)).toBe(true)
  })

  test('`langDir` from inline options resolves the files of locales it did not declare', async () => {
    const { generated } = await setupModule('nuxt.config')

    // `ja` comes from the `i18n` key but its file only exists under the inline `langDir`,
    // resolving it against the default `langDir` fails setup with ENOENT
    expect(generated).toMatch(/ja: \[\s*\{\s*key: "locale_ja_46json/)
    expect(generated).toMatch(/fr: \[\s*\{\s*key: "locale_fr_46json/)
  })
})

describe('runtime config', () => {
  // values are typed by their default here, as on Nuxt 5
  const inferred = { future: { compatibilityVersion: 5 } } satisfies NuxtConfig

  test('`detectBrowserLanguage` can be disabled by its environment variable', async () => {
    vi.stubEnv('NUXT_PUBLIC_I18N_DETECT_BROWSER_LANGUAGE', 'false')
    onTestFinished(() => void vi.unstubAllEnvs())
    const { runtime, resolved } = await setupModule('empty.config', inferred)

    expect(runtime.detectBrowserLanguage).toMatchObject({ redirectOn: 'root', useCookie: true })
    expect(resolved.detectBrowserLanguage).toBe(false)
  })

  test('`detectBrowserLanguage` properties can be overridden by environment variables', async () => {
    vi.stubEnv('NUXT_PUBLIC_I18N_DETECT_BROWSER_LANGUAGE_COOKIE_DOMAIN', 'example.test')
    vi.stubEnv('NUXT_PUBLIC_I18N_DETECT_BROWSER_LANGUAGE_USE_COOKIE', 'false')
    onTestFinished(() => void vi.unstubAllEnvs())
    const { resolved } = await setupModule('empty.config', inferred)

    expect(resolved.detectBrowserLanguage).toMatchObject({ cookieDomain: 'example.test', useCookie: false, redirectOn: 'root' })
  })

  test('`detectBrowserLanguage.fallbackLocale` accepts `null`', async () => {
    vi.stubEnv('NUXT_PUBLIC_I18N_DETECT_BROWSER_LANGUAGE', '{"fallbackLocale":null}')
    onTestFinished(() => void vi.unstubAllEnvs())
    const { resolved } = await setupModule('empty.config', inferred)

    expect(resolved.detectBrowserLanguage).toMatchObject({ fallbackLocale: null, redirectOn: 'root' })
  })

  test("`detectBrowserLanguage.useCookie` accepts `'manual'`", async () => {
    vi.stubEnv('NUXT_PUBLIC_I18N_DETECT_BROWSER_LANGUAGE_USE_COOKIE', 'manual')
    onTestFinished(() => void vi.unstubAllEnvs())
    const { resolved } = await setupModule('empty.config', inferred)

    expect(resolved.detectBrowserLanguage).toMatchObject({ useCookie: 'manual', redirectOn: 'root' })
  })

  test('`detectBrowserLanguage: false` ignores property variables until a JSON value enables it', async () => {
    vi.stubEnv('NUXT_PUBLIC_I18N_DETECT_BROWSER_LANGUAGE_USE_COOKIE', 'true')
    onTestFinished(() => void vi.unstubAllEnvs())
    const disabled = { ...inferred, i18n: { detectBrowserLanguage: false } } satisfies NuxtConfig
    const { runtime, resolved } = await setupModule('empty.config', disabled)

    expect(runtime.detectBrowserLanguage).toBe(false)
    expect(resolved.detectBrowserLanguage).toBe(false)

    vi.stubEnv('NUXT_PUBLIC_I18N_DETECT_BROWSER_LANGUAGE', '{"redirectOn":"all"}')
    const enabled = await setupModule('empty.config', disabled)

    expect(enabled.resolved.detectBrowserLanguage).toEqual({ redirectOn: 'all', useCookie: true })
  })

  // a declared schema replaces Nitro's `useRuntimeConfig` on Nuxt 4, which slows down every request
  test('a schema is only declared when values are typed by their default', async () => {
    vi.stubEnv('NUXT_PUBLIC_I18N_DETECT_BROWSER_LANGUAGE', 'false')
    onTestFinished(() => void vi.unstubAllEnvs())
    const { schemas, resolved } = await setupModule('empty.config')

    expect(schemas).toEqual([])
    expect(resolved.detectBrowserLanguage).toBe(false)
    expect((await setupModule('empty.config', inferred)).schemas).toHaveLength(1)
  })
})

describe('option warnings', () => {
  function warnings(rawOptions: NuxtI18nOptions, inlineOptions: NuxtI18nOptions = {}) {
    // the spy is reused within a test, without clearing it earlier calls are returned as well
    const warn = vi.spyOn(logger, 'warn').mockClear().mockImplementation(() => {})
    onTestFinished(() => void warn.mockRestore())
    const options = defu(inlineOptions, rawOptions, { strategy: 'no_prefix', experimental: { compactRoutes: true } }, DEFAULT_OPTIONS)
    const nuxt = { options: { _layers: [{}], imports: {}, experimental: {} } }
    prepareOptions({ options, rawOptions, i18nLayers: [] } as never, nuxt as never)
    return warn.mock.calls.flat().join('\n')
  }

  test('deprecated options only warn when they are set', () => {
    expect(warnings({})).not.toContain('deprecated')

    const messages = ['`types: \'legacy\'`', '`routesNameSeparator`', '`defaultLocaleRouteNameSuffix`', '`baseUrl` as a function']
      .map(option => `${option} is deprecated and will be removed in v11`)

    const deprecated = warnings({
      types: 'legacy',
      bundle: { compositionOnly: false },
      routesNameSeparator: '___',
      defaultLocaleRouteNameSuffix: 'default',
      baseUrl: () => 'https://example.com'
    })
    for (const message of messages) {
      expect(deprecated).toContain(message)
    }

    // e.g. `modules: [['@nuxtjs/i18n', options]]`, these are not in `nuxt.options.i18n`
    const inline = warnings({}, {
      types: 'legacy',
      bundle: { compositionOnly: false },
      routesNameSeparator: '-',
      defaultLocaleRouteNameSuffix: 'main',
      baseUrl: () => 'https://example.com'
    })
    for (const message of messages) {
      expect(inline).toContain(message)
    }
  })

  test('`compactRoutes` without effect only warns when the project enabled it', () => {
    expect(warnings({})).not.toContain('compactRoutes')
    expect(warnings({ experimental: { compactRoutes: true } })).toContain('`experimental.compactRoutes` is enabled but has no effect')
  })
})

describe('intlify aliases', () => {
  const moduleURL = new URL(import.meta.url)

  /** resolves the packages for an app outside of this repository, with empty `packages` in it */
  function resolveFor(packages: string[]) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'nuxt-i18n-app-')))
    onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }))

    for (const dir of packages) {
      mkdirSync(join(root, dir), { recursive: true })
      writeFileSync(join(root, dir, 'index.mjs'), '')
      writeFileSync(join(root, dir, 'package.json'), JSON.stringify({ exports: { '.': './index.mjs', './*': './*' } }))
    }

    const from = resolveVueI18nPackages(root, moduleURL)
    const resolved = Object.keys(from).map(name => [name, normalize(resolveModule(name, { url: from[name] }))])
    return { root, resolved: Object.fromEntries(resolved) as Record<string, string> }
  }

  test('use the `vue-i18n` of the app, and its `@intlify` dependencies instead of a hoisted copy', () => {
    const vueI18n = 'node_modules/vue-i18n'
    const coreBase = `${vueI18n}/node_modules/@intlify/core-base`
    const { root, resolved } = resolveFor([
      'node_modules/@intlify/shared',
      vueI18n,
      `${vueI18n}/node_modules/@intlify/shared`,
      coreBase,
      `${coreBase}/node_modules/@intlify/message-compiler`
    ])

    expect(resolved).toEqual({
      'vue-i18n': join(root, vueI18n, 'index.mjs'),
      '@intlify/shared': join(root, vueI18n, 'node_modules/@intlify/shared/index.mjs'),
      '@intlify/core-base': join(root, coreBase, 'index.mjs'),
      '@intlify/message-compiler': join(root, coreBase, 'node_modules/@intlify/message-compiler/index.mjs')
    })
  })

  test('bundle the resolved `vue-i18n` for every importer', async () => {
    const { root } = resolveFor(['node_modules/vue-i18n/dist'])
    const dist = join(root, 'node_modules/vue-i18n/dist')
    const server = await createServer({
      configFile: false,
      logLevel: 'silent',
      server: { middlewareMode: true, ws: false },
      plugins: [VueI18nPlugin.vite({ include: [], runtimeOnly: false }), vueI18nCopyPlugin(dist)]
    })
    onTestFinished(() => server.close())

    const resolved = await server.pluginContainer.resolveId('vue-i18n', resolve('src/runtime/plugins/i18n.ts'))
    expect(resolved?.id).toEqual(join(dist, 'vue-i18n.esm-bundler.js'))
  })

  test('use the `vue-i18n` of the module when the app has none', () => {
    const { root, resolved } = resolveFor(['node_modules/@intlify/shared'])

    expect(resolved['vue-i18n']).toEqual(normalize(resolveModule('vue-i18n', { url: moduleURL })))
    expect(resolved['@intlify/shared']).not.toContain(root)
  })
})

describe('nitro config', () => {
  test('bundles `@intlify/h3` and `@intlify/utils` into the nitro v2 server', async () => {
    const nuxt = await loadNuxt({ rootDir, configFile: 'empty.config', dev: false, overrides: { pages: false } })
    onTestFinished(() => nuxt.close())

    const nitroConfig = { alias: {}, virtual: {}, rollupConfig: { plugins: [] } } as Parameters<NuxtHooks['nitro:config']>[0]
    await nuxt.callHook('nitro:config', nitroConfig)

    expect(nitroConfig.externals?.inline).toEqual(expect.arrayContaining(['@intlify/h3', '@intlify/utils']))
    expect(normalize(nitroConfig.alias!['@intlify/h3']!)).toMatch(/\/@intlify\/h3\/dist\/index\.mjs$/)
  })

  test('bundles the i18n directory, and locale directories and a locale detector outside of it (#3890)', async () => {
    const nuxt = await loadNuxt({ rootDir, configFile: 'nuxt.config', dev: false, overrides: { pages: false } })
    onTestFinished(() => nuxt.close())

    const nitroConfig = { alias: {}, virtual: {}, rollupConfig: { plugins: [] } } as Parameters<NuxtHooks['nitro:config']>[0]
    await nuxt.callHook('nitro:config', nitroConfig)

    const isInlined = (path: string) => nitroConfig.externals!.inline!.some(x => typeof x === 'function' && x(join(rootDir, path)))
    expect(isInlined('i18n/lang/shared/common.js')).toBe(true)
    expect(isInlined('locale-provider/locales/common.js')).toBe(true)
    expect(isInlined('locale-detector.ts')).toBe(true)
    // a json file imports nothing, code next to it is left alone
    expect(isInlined('locale-provider/data/fr.json')).toBe(true)
    expect(isInlined('locale-provider/data/index.js')).toBe(false)
    expect(isInlined('i18n-other/common.js')).toBe(false)
    expect(isInlined('i18n/node_modules/pkg/index.js')).toBe(false)
  })

  test('warns about relative imports nitro v2 cannot resolve (#3890)', () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
    onTestFinished(() => warn.mockRestore())

    const { moduleParsed } = brokenImportsPlugin(createPathMatcher(['/app/i18n'], []), '/app') as { moduleParsed: (info: object) => void }
    const parse = (id: string, imported: string, external = true) =>
      moduleParsed({ id, importedIdResolutions: [{ id: imported, external }] })

    parse('/app/i18n/en.js', '/app/shared/bundled.ts', false)
    parse('/app/i18n/en.js', 'file:///app/shared/alias.js')
    parse('/app/i18n/en.js', '/app/i18n/typo.js')
    parse('/app/server/api/x.js', '/app/shared/common.js')
    expect(warn).not.toHaveBeenCalled()

    parse('/app/i18n/en.js', '/app/shared/common.js')
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('`i18n/en.js` imports `shared/common.js`'))
  })
})
