import { addComponent, addImportsSources, addPlugin, addRouteMiddleware, addTemplate, addTypeTemplate, addVitePlugin, defineNuxtModule, resolveModule, tryUseNitro, updateRuntimeConfig } from '@nuxt/kit'
import { defu } from 'defu'
import { setupPages } from './pages'
import { setupNitro } from './nitro'
import { extendBundler } from './bundler'
import { DEFAULT_OPTIONS } from './constants'
import type { HookResult } from '@nuxt/schema'
import type { I18nPublicRuntimeConfig, LocaleObject, NuxtI18nOptions } from './types'
import type { Locale } from 'vue-i18n'
import { createContext, prerenderableLocales, resolveContext } from './context'
import { prepareOptions } from './prepare/options'
import { prepareTypeGeneration } from './prepare/type-generation'
import { relative } from 'pathe'
import { generateTemplateNuxtI18nOptions } from './template'
import { generateI18nTypes, simplifyLocaleOptions } from './gen'
import { resolveVueI18nPackages } from './utils'

const moduleURL = new URL(import.meta.url)

// `false`, or the options typed by their defaults as Nuxt infers them
const DETECT_BROWSER_LANGUAGE_JSON_SCHEMA = {
  anyOf: [
    { const: false },
    {
      type: 'object',
      properties: {
        ...Object.fromEntries(
          Object.entries(DEFAULT_OPTIONS.detectBrowserLanguage).map(([key, value]) => [key, value == null ? {} : { type: typeof value }]),
        ),
        // also accept `null` and `'manual'`, which their defaults do not describe
        fallbackLocale: { type: ['null', 'string'] },
        useCookie: { anyOf: [{ type: 'boolean' }, { const: 'manual' }] },
      },
    },
  ],
}

// Standard Schema, Nuxt only reads its JSON Schema so nothing is validated here
const DETECT_BROWSER_LANGUAGE_SCHEMA = {
  '~standard': {
    version: 1,
    vendor: 'nuxt-i18n',
    validate: (value: unknown) => ({ value }),
    jsonSchema: {
      input: () => DETECT_BROWSER_LANGUAGE_JSON_SCHEMA,
      output: () => DETECT_BROWSER_LANGUAGE_JSON_SCHEMA,
    },
  },
}

export * from './types'

export default defineNuxtModule<NuxtI18nOptions>({
  meta: {
    name: '@nuxtjs/i18n',
    configKey: 'i18n',
    compatibility: {
      nuxt: '>=3.0.0-rc.11',
      server: 'nitro3',
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-ignore property removed in Nuxt 4
      bridge: false,
    },
  },
  defaults: DEFAULT_OPTIONS,
  async setup(i18nOptions, nuxt) {
    const ctx = createContext(i18nOptions, nuxt)

    prepareOptions(ctx, nuxt)

    addComponent({
      name: 'NuxtLinkLocale',
      filePath: ctx.resolver.resolve(ctx.runtimeDir, 'components/NuxtLinkLocale'),
    })

    addComponent({
      name: 'SwitchLocalePathLink',
      filePath: ctx.resolver.resolve(ctx.runtimeDir, 'components/SwitchLocalePathLink'),
    })

    addImportsSources({
      from: ctx.resolver.resolve(ctx.runtimeDir, 'composables/index'),
      imports: [
        'useI18n',
        'useRouteBaseName',
        'useLocalePath',
        'useLocaleRoute',
        'useSwitchLocalePath',
        'useLocaleHead',
        'useBrowserLocale',
        'useCookieLocale',
        'useSetI18nParams',
        'useI18nPreloadKeys',
        'defineI18nRoute',
        'defineI18nLocale',
        'defineI18nConfig',
      ],
    })

    const deps = [
      'vue-i18n',
      '@intlify/shared',
      '@intlify/core',
      '@intlify/core-base',
      '@intlify/utils',
      '@intlify/utils/h3',
      '@intlify/message-compiler',
    ]

    const resolveFrom = resolveVueI18nPackages(nuxt.options.rootDir, moduleURL)
    for (const dep of deps) {
      if (dep === 'vue-i18n' || dep === '@intlify/core') { continue }
      nuxt.options.alias[dep] = resolveModule(dep, { url: resolveFrom[dep] ?? moduleURL })
    }
    const vueI18nRuntimeOnly = !nuxt.options.dev && !nuxt.options._prepare && ctx.options.bundle?.runtimeOnly
    nuxt.options.alias['vue-i18n'] = resolveModule(`vue-i18n/dist/vue-i18n${vueI18nRuntimeOnly ? '.runtime' : ''}`, { url: resolveFrom['vue-i18n'] })
    nuxt.options.alias['@intlify/core'] = resolveModule(`@intlify/core/dist/core.node`, { url: moduleURL })
    nuxt.options.build.transpile.push('@nuxtjs/i18n', ...deps)

    // the aliased node build has no declaration file, drop the generated paths entries
    // so TS resolves types from the package `types` export (`dist/core.d.ts`) instead
    nuxt.hook('prepare:types', ({ tsConfig, nodeTsConfig, sharedTsConfig, serverTsConfig }) => {
      for (const cfg of [tsConfig, nodeTsConfig, sharedTsConfig, serverTsConfig]) {
        delete cfg?.compilerOptions?.paths?.['@intlify/core']
      }
    })

    nuxt.options.alias['#i18n'] = ctx.resolver.resolve('./runtime/composables/index')
    nuxt.options.alias['#i18n-kit'] = ctx.resolver.resolve('./runtime/kit')
    nuxt.options.alias['#internal-i18n-types'] = ctx.resolver.resolve('./types')
    nuxt.options.build.transpile.push('#i18n', '#i18n-kit', '#internal-i18n-types')

    /**
     * exclude ESM dependencies from optimization
     * @see https://github.com/nuxt/nuxt/blob/8db24c6a7fbcff7ab74b3ce1a196daece2f8c701/packages/vite/src/shared/client.ts#L9-L20
     */
    nuxt.options.vite.optimizeDeps ||= {}
    nuxt.options.vite.optimizeDeps.exclude ||= []
    nuxt.options.vite.optimizeDeps.exclude.push(...deps)

    /**
     * hoist deps and include i18n directories
     */
    nuxt.options.typescript.hoist ||= []
    nuxt.options.typescript.hoist.push(
      ...deps.filter(dep => !(dep in nuxt.options.alias)),
    )

    nuxt.options.typescript.tsConfig.include ||= []
    nuxt.options.typescript.tsConfig.include.push(
      ...ctx.i18nLayers.map(l => relative(nuxt.options.buildDir, l.i18nDir + '/**/*')),
    )

    addPlugin(ctx.resolver.resolve('./runtime/plugins/i18n'))
    if (nuxt.options.dev || nuxt.options._prepare) {
      addPlugin(ctx.resolver.resolve('./runtime/plugins/dev'))
    }
    if (ctx.options.experimental.preload) {
      addRouteMiddleware({ name: 'i18n-preload', path: ctx.resolver.resolve('./runtime/middleware/preload'), global: true }, { prepend: true })
    }
    addPlugin(ctx.resolver.resolve('./runtime/plugins/preload'))
    addPlugin(ctx.resolver.resolve('./runtime/plugins/route-locale-detect'))
    addPlugin(ctx.resolver.resolve('./runtime/plugins/ssg-detect'))
    addPlugin(ctx.resolver.resolve('./runtime/plugins/switch-locale-path-ssr'))

    /**
     * HMR plugin
     */
    if (nuxt.options.dev && ctx.options.hmr) {
      addVitePlugin({
        name: 'i18n:options-hmr',
        configureServer(server) {
          const reloadClient = () => server.ws.send({ type: 'full-reload' })

          server.ws.on('i18n:options-complex-invalidation', () => {
            // await dev reload if type generation is enabled, which only runs in nitro
            const nitro = ctx.options.experimental.typedOptionsAndMessages && tryUseNitro()
            if (nitro) {
              nitro.hooks.hookOnce('dev:reload', reloadClient)
              return
            }

            reloadClient()
          })
        },
      })
    }

    /**
     * generate vue-i18n and messages types using runtime server endpoint
     */
    await prepareTypeGeneration(ctx, nuxt)

    /**
     * allow other modules to register i18n hooks - locales and options will be resolved in this hook
     */
    nuxt.hook('modules:done', async () => {
      const resolved = await resolveContext(ctx, nuxt)

      addTemplate({
        filename: 'i18n-options.mjs',
        getContents: () => generateTemplateNuxtI18nOptions(resolved, false, nuxt),
      })

      /**
       * `$i18n` type narrowing based on 'legacy' or 'composition'
       * `locales` type narrowing based on generated configuration
       */
      addTypeTemplate({
        filename: 'types/i18n-plugin.d.ts',
        getContents: () => generateI18nTypes(nuxt, resolved),
      })

      /**
       * expose i18n options via runtime config for use in app/server contexts
       */
      // @ts-expect-error generated type
      nuxt.options.runtimeConfig.public.i18n = defu(nuxt.options.runtimeConfig.public.i18n, {
        baseUrl: resolved.options.baseUrl,
        defaultLocale: resolved.options.defaultLocale,
        rootRedirect: resolved.options.rootRedirect,
        redirectStatusCode: resolved.options.redirectStatusCode,
        skipSettingLocaleOnNavigate: resolved.options.skipSettingLocaleOnNavigate,
        locales: resolved.options.locales,
        detectBrowserLanguage: resolved.options.detectBrowserLanguage ?? DEFAULT_OPTIONS.detectBrowserLanguage,
        experimental: resolved.options.experimental,
        domainLocales: Object.fromEntries(
          resolved.options.locales.map((l) => {
            if (typeof l === 'string') {
              return [l, { domain: '' }]
            }
            return [l.code, { domain: l.domain ?? '' }]
          }),
        ) as I18nPublicRuntimeConfig['domainLocales'],
      })

      // the type inferred from the default rejects `false` on Nuxt 5, the seeded value stays the default
      // skipped on Nuxt 4 - any declared schema replaces Nitro's `useRuntimeConfig` with a slower one
      if (nuxt.options.future.compatibilityVersion >= 5) {
        await updateRuntimeConfig({ public: { i18n: { detectBrowserLanguage: DETECT_BROWSER_LANGUAGE_SCHEMA } } })
      }

      nuxt.options.runtimeConfig.public.i18n.locales = simplifyLocaleOptions(resolved, nuxt)

      // Prerender the hashed messages routes into `.output/public/` so lazy-loaded messages ship
      // as static assets (uploadable to a CDN) instead of being served from the dynamic Nitro route.
      if (resolved.options.experimental.prerenderMessages) {
        const messagesRoutes = prerenderableLocales(resolved).map(
          locale => `${resolved.options.serverRoutePrefix}/${resolved.localeHashes[locale]}/${locale}/messages.json`,
        )
        nuxt.hook('nitro:config', (config) => {
          config.prerender ??= {}
          config.prerender.routes ??= []
          config.prerender.routes.push(...messagesRoutes)
        })
      }

      /**
       * disable preloading/prefetching of locale files
       */
      nuxt.hook('build:manifest', (manifest) => {
        const langPaths = resolved.localeFilePaths.map(x => relative(nuxt.options.srcDir, x))

        for (const key in manifest) {
          if (langPaths.some(x => key.startsWith(x))) {
            manifest[key]!.prefetch = false
            manifest[key]!.preload = false
          }
        }
      })

      await setupPages(resolved, nuxt)

      extendBundler(resolved, nuxt)

      await setupNitro(resolved, nuxt)
    })
  },
})

// Prevent type errors while configuring locale codes, as generated types will conflict with changes
type UserNuxtI18nOptions = Omit<NuxtI18nOptions, 'locales'> & { locales?: string[] | LocaleObject<string>[] }

// Used by nuxt/module-builder for `types.d.ts` generation
export interface ModuleOptions extends UserNuxtI18nOptions {}

export interface ModulePublicRuntimeConfig {
  i18n: Partial<I18nPublicRuntimeConfig>
}
export interface ModuleHooks {
  'i18n:registerModule': (
    registerModule: (config: Pick<NuxtI18nOptions<unknown>, 'langDir' | 'locales'>) => void,
  ) => HookResult
}

export interface ModuleRuntimeHooks {
  // NOTE: To make type inference work the function signature returns `HookResult`
  // Should return `string | void`
  'i18n:beforeLocaleSwitch': <Context = unknown>(params: {
    oldLocale: Locale
    newLocale: Locale
    initialSetup: boolean
    /** @deprecated will be removed in v11, use `const context = useNuxtApp()` outside hook scope instead */
    context: Context
  }) => HookResult

  'i18n:localeSwitched': (params: { oldLocale: Locale, newLocale: Locale }) => HookResult
}

// Used by module for type inference in source code
declare module '#app' {
  interface RuntimeNuxtHooks extends ModuleRuntimeHooks {}
}

declare module '@nuxt/schema' {
  // typed through the interface so other modules can add their own options to it (#4138)
  interface NuxtConfig {
    ['i18n']?: Partial<ModuleOptions>
  }
  interface NuxtOptions {
    ['i18n']: ModuleOptions
  }
  interface NuxtHooks extends ModuleHooks {}
  interface PublicRuntimeConfig extends ModulePublicRuntimeConfig {}
}
