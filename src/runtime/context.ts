import { isRef, toRaw, unref } from 'vue'

import { useCookie, useRequestFetch, useRequestURL, useState } from '#imports'
import { localeLoaders } from '#build/i18n-options.mjs'
import { cloneDeep, containsMessages, fillMissing, getLocaleMessagesMergedCached, warnMissedMessageFunctions } from './shared/messages'
import { createPrerenderablePredicate, createRuntimeLoaderPredicate } from './shared/delivery'
import { createComposableContext } from './composable-context'
import { getComposer, getI18nTarget } from './compatibility'
import { canonicalDomainFromLocale, domainForHost, domainFromLocale } from './shared/domain'
import { isSupportedLocale } from './shared/locales'
import { resolveRootRedirect, useI18nDetection, useRuntimeI18n } from './shared/utils'
import { joinURL, parseURL } from 'ufo'
import { isFunction, isString } from '@intlify/shared'

import type { NuxtApp } from '#app'
import type { Composer, DefineLocaleMessage, I18n, Locale, LocaleMessages } from 'vue-i18n'
import type { ComposableContext } from './composable-context'
import type {
  BaseUrlResolveHandler,
  I18nPublicRuntimeConfig,
  NormalizedLocaleObject,
} from '#internal-i18n-types'

export const useLocaleConfigs = () =>
  useState<Record<string, { cacheable: boolean, fallbacks: string[] }> | undefined>(
    'i18n:cached-locale-configs',
    () => undefined,
  )

export const useResolvedLocale = () => useState<string>('i18n:resolved-locale', () => '')

/**
 * @internal
 */
export interface NuxtI18nContext {
  vueI18n: I18n
  config: I18nPublicRuntimeConfig
  /** Until the initial locale is settled: by the first navigation, or in plugin setup without route middleware */
  initial: boolean
  /** Hydrating a prerendered page on its payload path, the navigation to the address is the initial one */
  deferred: boolean
  /** The initial navigation can end after hydration (`deferred`) */
  isInitialLoad: () => boolean
  /** Locales which finished loading, and whether all of their messages loaded */
  loaded: Map<string, boolean>
  usesRuntimeLoaders: (locale: Locale) => boolean
  rootRedirect: { path: string, code: number } | undefined
  redirectStatusCode: number
  /** Get default locale */
  getDefaultLocale: () => string
  /** Get current locale */
  getLocale: () => string
  /** Set locale directly  */
  setLocale: (locale: string) => Promise<void>
  /** Set locale - suspend if `skipSettingLocaleOnNavigate` is enabled or `defer` is set */
  setLocaleSuspend: (locale: string, defer?: boolean, navigation?: unknown) => Promise<void>
  /** Get normalized runtime locales */
  getLocales: () => NormalizedLocaleObject[]
  /** Set locale to locale cookie */
  setCookieLocale: (locale: string) => void
  /** Set locale to locale cookie, unless writing it is left to the app (`useCookie: 'manual'`) */
  syncCookieLocale: (locale: string) => void
  /** Get current base URL */
  getBaseUrl: (locale?: string) => string
  /** Base URL for a locale, ignoring the current host (alternate links) */
  getCanonicalBaseUrl: (locale: string) => string
  /** Load locale messages */
  loadMessages: (locale: Locale) => Promise<void>
  composableCtx: ComposableContext
}

/**
 * `useRequestURL` reports the scheme the server was reached on: `http` behind a TLS-terminating
 * proxy, and nothing meaningful while prerendering. A configured `baseUrl` names the real one.
 * @internal exported for testing
 */
export function withConfiguredProtocol(
  url: { host: string, protocol: string },
  baseUrl: string | BaseUrlResolveHandler<unknown> | undefined,
): { host: string, protocol: string } {
  const protocol = !isFunction(baseUrl) && parseURL(baseUrl).protocol
  return protocol ? { host: url.host, protocol } : url
}

/**
 * Returns a getter resolving the base URL for a locale, joined with `app.baseURL` exactly
 * once - locale domains and `baseUrl` are configured without it (#3628, #3887).
 */
export function createBaseUrlGetter(opts: {
  baseUrl: string | (() => string) | undefined
  appBase: string
  domains: boolean
  getDomainForHost: () => string | undefined
  getDomainFromLocale: (locale: string) => string | undefined
}): (locale?: string) => string {
  const { baseUrl, appBase, domains, getDomainForHost, getDomainFromLocale } = opts
  const base = isFunction(baseUrl)
    ? baseUrl
    : () => (domains && getDomainForHost()) || baseUrl || ''
  return locale => joinURL((locale && getDomainFromLocale(locale)) || base(), appBase)
}

function useI18nCookie({ cookieKey, cookieOptions }: ReturnType<typeof useI18nDetection>) {
  const date = new Date()
  return useCookie<string | undefined>(cookieKey, {
    ...cookieOptions,
    readonly: false,
    expires: new Date(date.setDate(date.getDate() + 365)),
  })
}

type MessageStore = Pick<Composer, 'getLocaleMessage' | 'setLocaleMessage' | 'mergeLocaleMessage'>

export const isPrerenderable = createPrerenderablePredicate({
  dynamic: __I18N_DYNAMIC_LOCALES__,
  undeliverable: __I18N_UNDELIVERABLE_LOCALES__,
})

/**
 * Installs loaded messages into `i18n` by reference, with whatever the vue-i18n config already put
 * there filled in underneath. Installed trees may be shared with the message cache, so
 * `mergeLocaleMessage` - which deep copies into its target - gets a private copy first.
 *
 * Patches the composer, not the VueI18n facade: legacy `useI18n()` and `<i18n>` blocks reach
 * composer methods directly, and the facade delegates to it at call time.
 * @internal exported for testing
 */
export function createMessageInstaller(i18n: MessageStore, flatJson = false) {
  const byRef = new Map<string, object>()
  const merge = i18n.mergeLocaleMessage.bind(i18n) as (locale: string, message: object) => void
  const get = i18n.getLocaleMessage.bind(i18n)
  const set = i18n.setLocaleMessage.bind(i18n) as (locale: string, message: object) => void

  i18n.mergeLocaleMessage = ((locale: string, message: object) => {
    // `deepCopy` shares arrays, which would leave the copy aliased into the cache
    if (byRef.delete(locale)) {
      set(locale, cloneDeep(get(locale)))
    }
    merge(locale, message)
  }) as typeof i18n.mergeLocaleMessage

  i18n.setLocaleMessage = ((locale: string, message: object) => {
    byRef.delete(locale)
    set(locale, message)
  }) as typeof i18n.setLocaleMessage

  return (locale: string, message: object) => {
    // vue-i18n rewrites flat keys in place, so it can't be handed cached messages
    if (flatJson) { message = cloneDeep(message) }
    // an endpoint response carries the locale's fallbacks, so a shared fallback arrives once per
    // locale that falls back to it - reinstalling it would deep copy the tree both ways
    if (byRef.get(locale) === message) { return }
    // a second install has no small tree left to fill from - the first one is already in place
    if (byRef.has(locale)) {
      i18n.mergeLocaleMessage(locale, message)
      return
    }
    // whatever is present before anything is loaded comes from the vue-i18n config, and filling it
    // in underneath keeps the loaded tree shared instead of deep copying it into the config's
    set(locale, fillMissing(message, get(locale)))
    byRef.set(locale, message)
  }
}

export function createNuxtI18nContext(nuxt: NuxtApp, vueI18n: I18n, defaultLocale: string, flatJson = false): NuxtI18nContext {
  const i18n = getI18nTarget(vueI18n)
  const installMessages = import.meta.server ? createMessageInstaller(getComposer(vueI18n), flatJson) : undefined
  const runtimeI18n = useRuntimeI18n(nuxt)
  const detectConfig = useI18nDetection(runtimeI18n)
  const serverLocaleConfigs = useLocaleConfigs()
  const localeCookie = useI18nCookie(detectConfig)
  // `$fetch` is a global before Nuxt 4.5 and a `#build/fetch` export after, Nuxt 5 drops the global in the app
  const $fetch = useRequestFetch()

  /** Get computed config for locale */
  const getLocaleConfig = (locale: string) => serverLocaleConfigs.value![locale]
  // host and protocol cannot change while a context lives - one per request on the server, one per
  // app on the client - and every link and head tag resolves through here
  let url: { host: string, protocol: string } | undefined
  const requestUrl = () => (url ??= withConfiguredProtocol(useRequestURL({ xForwardedHost: true }), runtimeI18n.baseUrl))
  const getDomainFromLocale = (locale: string) =>
    domainFromLocale(runtimeI18n.domainLocales, requestUrl(), locale)
  const baseUrlOptions = {
    baseUrl: isFunction(runtimeI18n.baseUrl) ? () => (runtimeI18n.baseUrl as BaseUrlResolveHandler<unknown>)(nuxt) : runtimeI18n.baseUrl,
    appBase: nuxt.$config.app.baseURL,
    domains: __I18N_DOMAINS__,
    getDomainForHost: () => domainForHost(runtimeI18n.domainLocales, requestUrl()),
  }
  const getBaseUrl = createBaseUrlGetter({ ...baseUrlOptions, getDomainFromLocale })
  const getCanonicalBaseUrl = __I18N_DOMAINS__
    ? createBaseUrlGetter({
        ...baseUrlOptions,
        getDomainFromLocale: locale =>
          canonicalDomainFromLocale(runtimeI18n.domainLocales, requestUrl(), locale, runtimeI18n.defaultLocale),
      })
    : getBaseUrl
  const resolvedLocale = useResolvedLocale()
  if (__I18N_SERVER_REDIRECT__ && import.meta.server && nuxt.ssrContext?.event?.context?.nuxtI18n?.detectLocale) {
    resolvedLocale.value = nuxt.ssrContext.event.context.nuxtI18n.detectLocale
  }

  const buildUsesRuntimeLoaders = createRuntimeLoaderPredicate({
    ssr: __IS_SSR__,
    ssg: __IS_SSG__,
    prerender: !!import.meta.prerender,
    dynamic: __I18N_DYNAMIC_LOCALES__,
    undeliverable: __I18N_UNDELIVERABLE_LOCALES__,
  })

  // only prerendered responses reach the CDN - a dynamic locale in a hybrid build still fetches the
  // live handler, and SSR stays relative either way so it does not round-trip through the CDN
  const cdnPrefix = (locale: string) =>
    import.meta.client && __I18N_CDN__ && isPrerenderable(locale) ? (nuxt.$config.app.cdnURL || '') : ''

  const loadMessagesFromLoaders = async (locale: string) => {
    // merging `{}` for a `fallbackLocale` that is not a configured locale would create it
    if (locale in localeLoaders === false) { return }

    const loaded = await nuxt.runWithContext(() => getLocaleMessagesMergedCached(locale, localeLoaders[locale]))
    // switching back to a locale would deep copy its whole catalog into the reactive store again,
    // reading the raw messages to find nothing changed is far cheaper (#4187) - flat keys are
    // expanded by the merge, so those cannot be compared
    if (import.meta.client && !flatJson) {
      const current = (toRaw(unref(i18n.messages)) as Record<string, unknown>)[locale]
      if (containsMessages(current, loaded)) { return }
    }
    // vue-i18n rewrites flat keys in place on the tree it is handed, which shares subtrees with the
    // message cache
    const msg = flatJson ? cloneDeep(loaded) : loaded
    // dev always loads from loaders - warn when production would deliver this locale as JSON instead
    if (import.meta.dev && !buildUsesRuntimeLoaders(locale)) {
      warnMissedMessageFunctions(locale, msg)
    }
    i18n.mergeLocaleMessage(locale, msg)
  }

  const loadMessagesFromServer = async (locale: string) => {
    if (locale in localeLoaders === false) { return }

    // a response can embed fallback locales that belong to runtime loaders - merging those would
    // overwrite the loader-produced messages with a (possibly prerendered) build-time snapshot
    const deliverable = (messages: LocaleMessages<DefineLocaleMessage>) =>
      Object.keys(messages).filter(k => !ctx.usesRuntimeLoaders(k))

    // during SSR the messages endpoint runs in this same process - `$fetch` would serialize the
    // whole message tree to JSON and parse it back on every request
    const serverCtx = import.meta.server ? nuxt.ssrContext?.event?.context?.nuxtI18n : undefined
    if (serverCtx?.loadMessages && installMessages) {
      const messages = await serverCtx.loadMessages(locale)
      for (const k of deliverable(messages)) {
        installMessages(k, messages[k]!)
      }
      return
    }

    const headers: HeadersInit = getLocaleConfig(locale)?.cacheable ? {} : { 'Cache-Control': 'no-cache' }
    const url = joinURL(cdnPrefix(locale), __I18N_SERVER_ROUTE__, __I18N_LOCALE_HASHES__[locale]!, locale, 'messages.json')
    const messages = await $fetch<LocaleMessages<DefineLocaleMessage>>(url, { headers })
    for (const k of deliverable(messages)) {
      i18n.mergeLocaleMessage(k, messages[k])
    }
  }

  const ctx: NuxtI18nContext = {
    vueI18n,
    initial: true,
    deferred: false,
    isInitialLoad: () => ctx.initial || !!nuxt.isHydrating,
    loaded: new Map(),
    config: runtimeI18n,
    rootRedirect: resolveRootRedirect(runtimeI18n.rootRedirect),
    redirectStatusCode: runtimeI18n.redirectStatusCode ?? 302,
    // dev is forced onto the loaders regardless of the build's decision, so that edits to locale
    // files take effect
    usesRuntimeLoaders: locale => import.meta.dev || buildUsesRuntimeLoaders(locale),
    getDefaultLocale: () => defaultLocale,
    getLocale: () => unref(i18n.locale),
    setLocale: async (locale: string) => {
      const oldLocale = ctx.getLocale()
      if (locale === oldLocale || !isSupportedLocale(locale)) { return }

      if (isRef(i18n.locale)) {
        i18n.locale.value = locale
      } else {
        i18n.locale = locale
      }

      try {
        await nuxt.callHook('i18n:localeSwitched', { newLocale: locale, oldLocale })
      } finally {
        resolvedLocale.value = ctx.getLocale()
      }
    },
    setLocaleSuspend: async (locale: string, defer = false, navigation?: unknown) => {
      if (!isSupportedLocale(locale)) { return }

      ctx.vueI18n.__cancelPendingLocalePromise?.()
      ctx.vueI18n.__pendingLocale = locale
      ctx.vueI18n.__pendingLocaleNavigation = navigation
      ctx.vueI18n.__pendingLocalePromise = new Promise((resolve) => {
        let settled = false
        const clear = () => {
          if (settled) { return }
          settled = true
          ctx.vueI18n.__pendingLocale = undefined
          ctx.vueI18n.__pendingLocaleNavigation = undefined
          ctx.vueI18n.__resolvePendingLocalePromise = undefined
          ctx.vueI18n.__cancelPendingLocalePromise = undefined
          resolve()
        }
        ctx.vueI18n.__resolvePendingLocalePromise = async () => {
          try {
            ctx.syncCookieLocale(locale)
            await ctx.setLocale(locale)
          } finally {
            clear()
          }
        }
        ctx.vueI18n.__cancelPendingLocalePromise = clear
      })

      if (!defer && (import.meta.server || ctx.isInitialLoad() || !ctx.config.skipSettingLocaleOnNavigate)) {
        await ctx.vueI18n.__resolvePendingLocalePromise?.()
      }
    },
    // string locales carry no domain configuration, they normalize to the empty form
    getLocales: () =>
      unref(i18n.locales).map(x =>
        isString(x) ? { code: x, domains: [], defaultForDomains: [] } : (x as NormalizedLocaleObject<string>),
      ),
    setCookieLocale: (locale: string) => {
      if (detectConfig.useCookie && isSupportedLocale(locale)) {
        localeCookie.value = locale
      }
    },
    syncCookieLocale: (locale: string) => {
      if (detectConfig.syncCookie) {
        ctx.setCookieLocale(locale)
      }
    },
    getBaseUrl,
    getCanonicalBaseUrl,
    loadMessages: async (locale: string) => {
      // prevent multiple loads during the initial load
      if (ctx.isInitialLoad() && ctx.loaded.has(locale)) { return }

      let complete = true
      try {
        const fallbacks = getLocaleConfig(locale)?.fallbacks ?? []
        const chain = fallbacks.includes(locale) ? fallbacks : [...fallbacks, locale]
        // the endpoint merges a locale with its fallbacks, so one request covers a chain of them -
        // except for fallbacks an app-context config declares, which nitro never gets to read (#4150)
        if (!__I18N_APP_CONTEXT_CONFIG__ && !chain.some(x => ctx.usesRuntimeLoaders(x))) {
          return await loadMessagesFromServer(locale)
        }
        // a mixed chain has to take each locale from whichever source holds it, and one failing
        // fallback should not keep the rest from loading
        await Promise.all(chain.map(async (k) => {
          try {
            await (ctx.usesRuntimeLoaders(k) ? loadMessagesFromLoaders(k) : loadMessagesFromServer(k))
          } catch (e) {
            complete = false
            console.warn(`Failed to load messages for locale "${k}"`, e)
          }
        }))
      } catch (e) {
        complete = false
        console.warn(`Failed to load messages for locale "${locale}"`, e)
      } finally {
        ctx.loaded.set(locale, complete)
      }
    },
    composableCtx: undefined!,
  }
  ctx.composableCtx = createComposableContext(ctx, nuxt)
  return ctx
}

export function useNuxtI18nContext(nuxt: NuxtApp) {
  if (nuxt._nuxtI18n == null) {
    throw new Error('Nuxt I18n context has not been set up yet.')
  }
  return nuxt._nuxtI18n
}
