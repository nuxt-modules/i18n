import { addBuildPlugin, addRspackPlugin, addVitePlugin, addWebpackPlugin, extendViteConfig } from '@nuxt/kit'
import VueI18nPlugin from '@intlify/unplugin-vue-i18n'
import { dirname } from 'pathe'
import { toArray } from './utils'
import { TransformMacroPlugin } from './transform/macros'
import { ResourcePlugin } from './transform/resource'
import { JsonParseMessagesPlugin } from './transform/json-parse'
import { TransformI18nFunctionPlugin } from './transform/i18n-function-injection'
import { HeistPlugin } from './transform/heist'
import { setupMessageKeys } from './transform/message-keys'

import type { Nuxt } from '@nuxt/schema'
import type { PluginOptions } from '@intlify/unplugin-vue-i18n'
import type { RollupPlugin } from 'unplugin'
import type { BundlerPluginOptions } from './transform/utils'
import type { ResolvedI18nContext } from './context'
import { DEFAULT_CACHE_LIFETIME, DEFAULT_COOKIE_KEY, DYNAMIC_PARAMS_KEY, SWITCH_LOCALE_PATH_LINK_IDENTIFIER } from './constants'
import { version } from '../package.json'

export function extendBundler(ctx: ResolvedI18nContext, nuxt: Nuxt) {
  /**
   * shared plugins (nuxt/nitro)
   */
  const pluginOptions: BundlerPluginOptions = {
    sourcemap: !!nuxt.options.sourcemap.server || !!nuxt.options.sourcemap.client,
  }
  const resourcePlugin = ResourcePlugin(pluginOptions, ctx)

  addBuildPlugin(resourcePlugin)
  nuxt.hook('nitro:config', async (cfg) => {
    cfg.rollupConfig!.plugins = (await cfg.rollupConfig!.plugins) || []
    cfg.rollupConfig!.plugins = toArray(cfg.rollupConfig!.plugins)
    cfg.rollupConfig!.plugins.push(HeistPlugin(pluginOptions, ctx).rollup())
    // nitro 3 ignores `enforce`, vite would reject the virtual ids first if package.json has `imports` (#4275)
    const { resolveId, ...nitroResourcePlugin } = resourcePlugin.rollup() as RollupPlugin
    const handler = resolveId as Extract<typeof resolveId, (...args: never[]) => unknown>
    cfg.rollupConfig!.plugins.push({
      ...nitroResourcePlugin,
      resolveId: { order: 'pre', filter: { id: /^#nuxt-i18n\// }, handler },
    })
  })

  /**
   * shared plugins (vite/webpack/rspack)
   */
  // only fully readable resources - since vite 8, matching anything else makes unplugin-vue-i18n
  // load it raw during dev SSR, skipping the `defineI18nLocale` transform (#4049) and failing
  // outright on syntax it cannot parse (#3961)
  const localePaths = [...new Set(ctx.localeFileMetas.filter(m => m.type === 'static').map(m => m.path))]

  const vueI18nPluginOptions: PluginOptions = {
    ...ctx.options.bundle,
    ...ctx.options.compilation,
    ...ctx.options.customBlocks,
    allowDynamic: true,
    optimizeTranslationDirective: false,
    include: localePaths.length ? localePaths : [],
  }
  if (ctx.options.experimental.optimizeMessageBundling) {
    // precompiling only pays off client-side - the server graphs serve static resources raw
    // (JsonParseMessagesPlugin) and need the runtime compiler regardless of the client bundle settings
    const serverPluginOptions: PluginOptions = {
      ...vueI18nPluginOptions,
      dropMessageCompiler: false,
      runtimeOnly: false,
      include: localePaths.filter(x => !ctx.rawResourcePaths.has(x)),
    }
    // `prepend` - without it kit appends after ResourcePlugin, which then claims the virtual ids
    addVitePlugin(() => JsonParseMessagesPlugin(ctx).vite(), { client: false, prepend: true })
    // `prepend` - kit's environment wrapper drops the inner `enforce: 'pre'` for `post`, landing
    // the resource transform after vite's builtin json-to-esm (#4116)
    addVitePlugin(() => VueI18nPlugin.vite(vueI18nPluginOptions), { server: false, prepend: true })
    addVitePlugin(() => VueI18nPlugin.vite(serverPluginOptions), { client: false, prepend: true })
    addWebpackPlugin(() => VueI18nPlugin.webpack(vueI18nPluginOptions))
  } else {
    addBuildPlugin({
      vite: () => VueI18nPlugin.vite(vueI18nPluginOptions),
      webpack: () => VueI18nPlugin.webpack(vueI18nPluginOptions),
    })
  }
  const vueI18nDist = dirname(nuxt.options.alias['vue-i18n']!)
  addVitePlugin(vueI18nCopyPlugin(vueI18nDist))
  addWebpackPlugin({
    apply: (compiler: WebpackCompiler) => { compiler.options.resolve.alias['vue-i18n/dist'] = vueI18nDist },
  })
  setupMessageKeys(ctx, nuxt)
  addBuildPlugin(TransformMacroPlugin(pluginOptions))
  if (ctx.options.autoDeclare && nuxt.options.imports.autoImport !== false) {
    addBuildPlugin(TransformI18nFunctionPlugin(pluginOptions))
  }

  // computed when the bundlers read their config, once nitro (if any) has settled `staticDeploy`
  extendViteConfig((config) => {
    config.define = Object.assign({}, config.define, getDefineConfig(ctx, false, nuxt))
  })
  const definePlugin = {
    apply: (compiler: DefinePluginCompiler) => new compiler.webpack.DefinePlugin(getDefineConfig(ctx, false, nuxt)).apply(compiler),
  }
  addWebpackPlugin(definePlugin)
  addRspackPlugin(definePlugin)
}

/** `unplugin-vue-i18n` aliases `vue-i18n` by name, the module would import its own copy instead of the resolved one */
export function vueI18nCopyPlugin(dist: string) {
  return {
    name: 'nuxtjs:i18n-vue-i18n-copy',
    enforce: 'pre' as const,
    resolveId(id: string) {
      if (id.startsWith('vue-i18n/dist/')) { return id.replace('vue-i18n/dist', dist) }
    },
  }
}

interface WebpackCompiler {
  options: { resolve: { alias: Record<string, string> } }
}

interface DefinePluginCompiler {
  // a method, an arrow property is not assignable once the types of webpack or rspack are installed
  webpack: { DefinePlugin: new (define: Record<string, string>) => { apply(compiler: DefinePluginCompiler): void } }
}

export function getDefineConfig(
  ctx: ResolvedI18nContext,
  server: boolean,
  nuxt: Nuxt,
) {
  const { options, dynamicLocales, undeliverableLocales, localeFileMetas, localeHashes } = ctx
  // every cache site is guarded per loader (`cache`) or per locale (`isLocaleCacheable`), so this
  // only decides whether the mechanism exists at all
  const cacheLifetime = options.experimental.cacheLifetime
    ?? (localeFileMetas.some(m => m.cache) ? DEFAULT_CACHE_LIFETIME : -1)
  const isCacheEnabled = cacheLifetime >= 0 && (!nuxt.options.dev || !!options.experimental.devCache)

  // TODO: simplify to `pages.enabled` when the minimum Nuxt version is raised to v4, Nuxt <3.16 sets a boolean
  const { pages } = nuxt.options
  const pagesEnabled = typeof pages === 'object' ? pages.enabled !== false : pages !== false

  const common = {
    __IS_SSR__: String(ctx.ssr),
    __IS_SSG__: String(ctx.staticDeploy),
    __PARALLEL_PLUGIN__: String(options.parallelPlugin),
    __DYNAMIC_PARAMS_KEY__: JSON.stringify(DYNAMIC_PARAMS_KEY),
    __DEFAULT_COOKIE_KEY__: JSON.stringify(DEFAULT_COOKIE_KEY),
    __NUXT_I18N_VERSION__: JSON.stringify(version),
    __SWITCH_LOCALE_PATH_LINK_IDENTIFIER__: JSON.stringify(SWITCH_LOCALE_PATH_LINK_IDENTIFIER),
    __I18N_STRATEGY__: JSON.stringify(options.strategy),
    // gate for domain-based locale resolution
    __I18N_DOMAINS__: String(options.differentDomains || options.multiDomainLocales),
    __ROUTE_NAME_SEPARATOR__: JSON.stringify(options.routesNameSeparator),
    __ROUTE_NAME_DEFAULT_SUFFIX__: JSON.stringify(options.defaultLocaleRouteNameSuffix),
    __TRAILING_SLASH__: String(options.trailingSlash),
    __DEFAULT_DIRECTION__: JSON.stringify(options.defaultDirection),
    __I18N_CACHE__: String(isCacheEnabled),
    __I18N_CACHE_LIFETIME__: JSON.stringify(cacheLifetime),
    __I18N_HTTP_CACHE_DURATION__: JSON.stringify(options.experimental.httpCacheDuration ?? 10),
    __I18N_DYNAMIC_LOCALES__: JSON.stringify(dynamicLocales),
    __I18N_UNDELIVERABLE_LOCALES__: JSON.stringify(undeliverableLocales),
    __I18N_APP_CONTEXT_CONFIG__: String(ctx.vueI18nConfigPaths.some(x => x.appContext)),
    __I18N_PRELOAD__: String(!!options.experimental.preload && !nuxt.options.dev),

    __I18N_ROUTING__: String(pagesEnabled && options.strategy !== 'no_prefix'),
    // mirrors the build time gate in `localizeRoutes`, an ungated flag makes the runtime take
    // compact route branches against a table that has none
    __I18N_COMPACT_ROUTES__: String(
      !!options.experimental?.compactRoutes
      && !options.differentDomains
      && !options.multiDomainLocales
      && options.strategy !== 'no_prefix',
    ),
    __I18N_STRICT_SEO__: JSON.stringify(!!options.experimental.strictSeo),
    __I18N_SERVER_ROUTE__: JSON.stringify(options.serverRoutePrefix),
    // SSG already prerenders the messages routes (runtime `prerenderRoutes`), so they exist at the
    // CDN origin there too — honor `app.cdnURL` for both that and the opt-in `prerenderMessages`.
    __I18N_CDN__: String(!!nuxt.options.app.cdnURL && (!!options.experimental.prerenderMessages || ctx.staticDeploy)),
    __I18N_LOCALE_HASHES__: JSON.stringify(localeHashes),
    __I18N_SERVER_REDIRECT__: JSON.stringify(!!options.experimental.nitroContextDetection),
  }

  if (nuxt.options.ssr || !server) {
    return {
      ...common,
      __VUE_I18N_LEGACY_API__: String(!(options.bundle?.compositionOnly ?? true)),
      __VUE_I18N_FULL_INSTALL__: String(options.bundle?.fullInstall ?? true),
      __INTLIFY_PROD_DEVTOOLS__: 'false',
      // nitro compiles the messages for `useTranslation` at runtime
      __INTLIFY_DROP_MESSAGE_COMPILER__: String(!server && (options.bundle?.dropMessageCompiler ?? false)),
    }
  }

  return common
}
