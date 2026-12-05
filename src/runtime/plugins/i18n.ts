import { computed, ref, watch } from 'vue'
import { createI18n } from 'vue-i18n'
import { defineNuxtPlugin, prerenderRoutes, useRequestEvent, useRequestURL } from '#imports'
import { localeCodes, normalizedLocales } from '#build/i18n-options.mjs'
import { loadAndSetLocale, navigate } from '../utils'
import { extendI18n } from '../routing/i18n'
import { getI18nTarget } from '../compatibility'
import { _useLocaleHead, localeHead } from '../routing/head'
import { useLocalePath, useLocaleRoute, useRouteBaseName, useSwitchLocalePath } from '../composables'
import { createLocaleConfigs, resolveDefaultLocale, resolveSupportedLocale } from '../shared/locales'
import { setupVueI18nOptions } from '../shared/vue-i18n'
import { createSharedMessageResolver } from '../message-resolver'
import { type NuxtI18nContext, createNuxtI18nContext, isPrerenderable, useLocaleConfigs } from '../context'
import { useI18nDetection, useRuntimeI18n, warnDeprecated } from '../shared/utils'
import { useDetectors } from '../shared/detection'
import { setupMultiDomainLocales } from '../routing/domain'
import { getRouter } from '../composable-context'
import { getDomainLocales, withRuntimeDomain } from '../shared/domain'

import type { Composer, TranslateOptions } from 'vue-i18n'
import type { I18nHeadOptions } from '#internal-i18n-types'
import type { I18nServerContext } from '../server/context'

export default defineNuxtPlugin({
  name: 'i18n:plugin',
  parallel: __PARALLEL_PLUGIN__,
  async setup(nuxt) {
    Object.defineProperty(nuxt.versions, 'nuxtI18n', { get: () => __NUXT_I18N_VERSION__ })
    const runtimeI18n = useRuntimeI18n(nuxt)
    const event = useRequestEvent(nuxt)
    // options resolved without the app are missing what an app-context config contributes (#4150)
    const preloadedOptions = __I18N_APP_CONTEXT_CONFIG__ ? undefined : event?.context?.nuxtI18n?.vueI18nOptions
    const host = useRequestURL({ xForwardedHost: true }).host
    const _defaultLocale = resolveDefaultLocale(host, runtimeI18n.defaultLocale, getDomainLocales(runtimeI18n.domainLocales))
    const optionsI18n = preloadedOptions || (await setupVueI18nOptions(_defaultLocale))

    const localeConfigs = useLocaleConfigs()
    if (__I18N_APP_CONTEXT_CONFIG__) {
      // the fallbacks such a config declares only exist on the options the app just resolved, which
      // can differ between the server and the browser - a prerendered page has no request to read
      localeConfigs.value = createLocaleConfigs(optionsI18n.fallbackLocale)
    } else if (import.meta.server) {
      localeConfigs.value = event!.context.nuxtI18n?.localeConfigs || {}
    } else {
      // fallback when server is disabled
      localeConfigs.value ??= createLocaleConfigs(optionsI18n.fallbackLocale)
    }

    if (__I18N_DOMAINS__) {
      setupMultiDomainLocales(optionsI18n.defaultLocale, __I18N_STRATEGY__, getRouter(nuxt))
    }

    prerenderRoutes(
      localeCodes
        .filter(isPrerenderable)
        .map(locale => `${__I18N_SERVER_ROUTE__}/${__I18N_LOCALE_HASHES__[locale]}/${locale}/messages.json`),
    )

    // create i18n instance - vue-i18n leaves flat keys alone when given a resolver, so `flatJson` keeps its own
    const sharedResolver = import.meta.server && optionsI18n.messageResolver == null && !optionsI18n.flatJson
    const i18n = createI18n(sharedResolver ? { ...optionsI18n, messageResolver: createSharedMessageResolver() } : optionsI18n)
    const detectors = useDetectors(event, useI18nDetection(runtimeI18n), runtimeI18n, host)

    const ctx = createNuxtI18nContext(nuxt, i18n, optionsI18n.defaultLocale, !!optionsI18n.flatJson)
    nuxt._nuxtI18n = ctx

    if (__I18N_STRIP_UNUSED__ && import.meta.server) {
      wrapTranslationFunctions(ctx, event?.context.nuxtI18n)
    }

    // extend i18n instance
    extendI18n(i18n, {
      extendComposer(composer) {
        composer.locales = computed(() =>
          runtimeI18n.locales.map(locale => withRuntimeDomain(locale, runtimeI18n.domainLocales)),
        )
        composer.localeCodes = computed(() => localeCodes)

        const _baseUrl = ref(ctx.getBaseUrl())
        composer.baseUrl = computed(() => _baseUrl.value)

        if (import.meta.client) {
          watch(composer.locale, () => (_baseUrl.value = ctx.getBaseUrl()))
        }

        composer.strategy = __I18N_STRATEGY__
        composer.localeProperties = computed(() =>
          withRuntimeDomain(
            normalizedLocales.find(l => l.code === composer.locale.value)
            || { code: composer.locale.value, domains: [], defaultForDomains: [] },
            runtimeI18n.domainLocales,
          ),
        )
        composer.setLocale = async (locale: string) => {
          await loadAndSetLocale(nuxt, locale)
          await nuxt.runWithContext(() => navigate(nuxt, nuxt.$router.currentRoute.value, locale))
        }
        composer.loadLocaleMessages = ctx.loadMessages

        composer.differentDomains = __I18N_DOMAINS__
        composer.defaultLocale = optionsI18n.defaultLocale

        composer.getBrowserLocale = () =>
          import.meta.client
            ? resolveSupportedLocale(detectors.navigator())
            : resolveSupportedLocale(detectors.header())

        composer.getLocaleCookie = () => resolveSupportedLocale(detectors.cookie())
        composer.setLocaleCookie = ctx.setCookieLocale

        composer.finalizePendingLocaleChange = async () => {
          if (!i18n.__pendingLocale) { return }
          await i18n.__resolvePendingLocalePromise?.()
        }
        composer.waitForPendingLocaleChange = async () => {
          await i18n?.__pendingLocalePromise
        }
      },
      extendComposerInstance(instance, c) {
        // Set the extended properties on local scope composer instance
        const props: [keyof Composer, PropertyDescriptor['get']][] = [
          ['locales', () => c.locales],
          ['localeCodes', () => c.localeCodes],
          ['baseUrl', () => c.baseUrl],
          ['strategy', () => __I18N_STRATEGY__],
          ['localeProperties', () => c.localeProperties],
          ['setLocale', () => (locale: string) => Reflect.apply(c.setLocale, c, [locale])],
          ['loadLocaleMessages', () => (locale: string) => Reflect.apply(c.loadLocaleMessages, c, [locale])],
          ['differentDomains', () => __I18N_DOMAINS__],
          ['defaultLocale', () => c.defaultLocale],
          ['getBrowserLocale', () => () => Reflect.apply(c.getBrowserLocale, c, [])],
          ['getLocaleCookie', () => () => Reflect.apply(c.getLocaleCookie, c, [])],
          ['setLocaleCookie', () => (locale: string) => Reflect.apply(c.setLocaleCookie, c, [locale])],
          ['finalizePendingLocaleChange', () => () => Reflect.apply(c.finalizePendingLocaleChange, c, [])],
          ['waitForPendingLocaleChange', () => () => Reflect.apply(c.waitForPendingLocaleChange, c, [])],
        ]

        for (const [key, get] of props) {
          Object.defineProperty(instance, key, { get })
        }
      },
    })

    nuxt.vueApp.use(i18n)

    /**
     * We inject `i18n.global` to **nuxt app instance only** as vue-i18n has already been injected into vue
     * from https://github.com/nuxt/nuxt/blob/a995f724eadaa06d5443b188879ac18dfe73de2e/packages/nuxt/src/app/nuxt.ts#L295-L299
     */
    Object.defineProperty(nuxt, '$i18n', { get: () => getI18nTarget(i18n) })

    nuxt.provide('localeHead', (options: I18nHeadOptions) => {
      if (import.meta.dev) { warnDeprecated('`$localeHead()`', '`useLocaleHead()`') }
      return localeHead(nuxt._nuxtI18n.composableCtx, options)
    })
    nuxt.provide('localePath', useLocalePath(nuxt))
    nuxt.provide('localeRoute', useLocaleRoute(nuxt))
    const routeBaseName = useRouteBaseName(nuxt)
    nuxt.provide('routeBaseName', routeBaseName)
    nuxt.provide('getRouteBaseName', (...args: Parameters<typeof routeBaseName>) => {
      if (import.meta.dev) { warnDeprecated('`$getRouteBaseName()`', '`$routeBaseName()`') }
      return routeBaseName(...args)
    })
    nuxt.provide('switchLocalePath', useSwitchLocalePath(nuxt))

    if (__I18N_STRICT_SEO__) {
      // enable head tag management after most of the i18n setup is done
      nuxt.hook(import.meta.server ? 'app:rendered' : 'app:mounted', () => {
        const composableCtx = nuxt._nuxtI18n.composableCtx
        _useLocaleHead(composableCtx, composableCtx.seoSettings as Required<I18nHeadOptions>)
      })
    }
  },
})

/**
 * Wrap translation functions to track translation keys used during SSR
 */
function wrapTranslationFunctions(ctx: NuxtI18nContext, serverI18n: I18nServerContext | undefined) {
  if (!serverI18n) { return }

  const i18n = ctx.vueI18n.global
  const originalT = i18n.t.bind(i18n)
  type TParams = Parameters<typeof originalT>
  i18n.t = (
    key: string,
    listOrNamed?: string | number | unknown[] | Record<string, unknown>,
    opts?: TranslateOptions<string> | number | string,
  ) => {
    const locale = ((typeof opts === 'object' && opts?.locale) || ctx.getLocale()) as string
    serverI18n?.trackKey(key, locale)
    // @ts-expect-error type mismatch

    return originalT(key, listOrNamed as TParams[1], opts)
  }

  const originalTe = i18n.te.bind(i18n)
  i18n.te = (key, locale) => {
    serverI18n?.trackKey(key, locale || ctx.getLocale())
    return originalTe(key, locale)
  }

  const originalTm = i18n.tm.bind(i18n)
  i18n.tm = (key) => {
    serverI18n?.trackKey(key, ctx.getLocale())
    return originalTm(key)
  }
}
