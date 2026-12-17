import { computed, ref, toRaw, watch } from 'vue'
import { createI18n } from 'vue-i18n'
import { resolveValue } from '@intlify/core-base'
import { defineNuxtPlugin, prerenderRoutes, tryUseNuxtApp, useRequestEvent, useRequestURL } from '#imports'
import { localeCodes, normalizedLocales } from '#build/i18n-options.mjs'
import { loadAndSetLocale, navigate } from '../utils'
import { extendI18n } from '../routing/i18n'
import { getComposer, getI18nTarget } from '../compatibility'
import { _useLocaleHead, localeHead } from '../routing/head'
import { useLocalePath, useLocaleRoute, useRouteBaseName, useSwitchLocalePath } from '../composables'
import { createLocaleConfigs, resolveDefaultLocale, resolveSupportedLocale } from '../shared/locales'
import { type ResolvedI18nOptions, setupVueI18nOptions } from '../shared/vue-i18n'
import { createNuxtI18nContext, isPrerenderable, useLocaleConfigs } from '../context'
import { useI18nDetection, useRuntimeI18n, warnDeprecated } from '../shared/utils'
import { useDetectors } from '../shared/detection'
import { setupMultiDomainLocales } from '../routing/domain'
import { getRouter } from '../composable-context'
import { getDomainLocales, withRuntimeDomain } from '../shared/domain'

import type { Composer } from 'vue-i18n'
import type { NuxtApp } from '#app'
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
      localeConfigs.value = event!.context.nuxtI18n?.localeConfigs || createLocaleConfigs(optionsI18n.fallbackLocale)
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

    // create i18n instance
    const i18n = __I18N_STRIP_UNUSED__ && import.meta.server && event?.context.nuxtI18n
      ? createTrackedI18n(optionsI18n, event.context.nuxtI18n)
      : __I18N_STRIP_UNUSED__ && import.meta.client
        ? createCompletingI18n(optionsI18n, nuxt as NuxtApp, localeConfigs)
        : createI18n(optionsI18n)
    const detectors = useDetectors(event, useI18nDetection(runtimeI18n), runtimeI18n, host)

    const ctx = createNuxtI18nContext(nuxt, i18n, optionsI18n.defaultLocale, !!optionsI18n.flatJson)
    nuxt._nuxtI18n = ctx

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
        composer.loadLocaleMessages = async (locale) => { await ctx.loadMessages(locale) }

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

/** Create an instance which passes the messages and key of every lookup to `onResolve` */
function createObservedI18n(options: ResolvedI18nOptions, onResolve: (key: string, message: unknown, value: unknown, messages: Record<string, unknown>) => void) {
  const resolve = options.messageResolver ?? resolveValue
  const i18n = createI18n({
    ...options,
    messageResolver(message, key) {
      const value = resolve(message, key)
      onResolve(key, message, value, toRaw(messages.value))
      return value
    },
  })
  const composer = getComposer(i18n)
  const messages = composer.messages

  // vue-i18n leaves the flat keys of its initial messages alone when given a resolver
  if (options.flatJson && !options.messageResolver) {
    for (const locale of composer.availableLocales) {
      composer.setLocaleMessage(locale, composer.getLocaleMessage(locale))
    }
  }

  return i18n
}

/**
 * Track the message keys resolved during SSR. The resolver sees every lookup, the translation functions
 * miss those of `<i18n-t>`, linked messages and fallback locales.
 */
function createTrackedI18n(options: ResolvedI18nOptions, serverI18n: I18nServerContext) {
  const localesOf = new WeakMap<object, string[]>()
  return createObservedI18n(options, (key, message, _, messages) => {
    const target = toRaw(message) as object
    let locales = localesOf.get(target)
    if (!locales) {
      locales = Object.keys(messages).filter(locale => toRaw(messages[locale]) === target)
      locales.length && localesOf.set(target, locales)
    }
    // local composers resolve linked messages through the app vue-i18n created last, which can be that of another request
    const ctx = tryUseNuxtApp()?.ssrContext?.event.context.nuxtI18n ?? serverI18n
    for (const locale of locales) { ctx.trackKey(key, locale) }
  })
}

/**
 * Loads the complete messages when looking up a key the server did not expect, vue-i18n renders again once merged
 */
function createCompletingI18n(options: ResolvedI18nOptions, nuxt: NuxtApp, localeConfigs: ReturnType<typeof useLocaleConfigs>) {
  let pending: Promise<void> | undefined
  return createObservedI18n(options, (key, _, value, messages) => {
    const ctx = nuxt._nuxtI18n
    const locale = value == null && ctx?.getLocale()
    if (!locale || !ctx.preloaded.has(locale) || ctx.missingKeys.has(key)) { return }
    // missing from the locale but not from its fallbacks
    const chain = [locale, ...(localeConfigs.value?.[locale]?.fallbacks ?? [])].map(x => toRaw(messages[x]) as Record<string, unknown>)
    if (chain.some(x => resolveValue(x, key) != null || x?.[key] != null)) { return }
    // messages of a chain which partially loaded render this key again, that should not request them again
    ctx.missingKeys.add(key)
    pending ??= ctx.completeMessages(locale).then((loaded) => {
      if (loaded) { ctx.preloaded.delete(locale) }
      pending = undefined
    })
  })
}
