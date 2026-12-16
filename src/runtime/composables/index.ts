import { tryUseNuxtApp, useCookie, useNuxtApp, useRequestEvent, useRoute } from '#imports'
import { getCurrentInstance, ref, watch } from 'vue'
import { withoutFragment } from 'ufo'
import { isMessageAST } from '@intlify/core-base'
import { isObject } from '@intlify/shared'
import { useI18n as _useI18n } from 'vue-i18n'
import { _useLocaleHead, _useSetI18nParams } from '../routing/head'
import { useComposableContext } from '../composable-context'
import { getComposer } from '../compatibility'
import { localePath, localeRoute, switchLocalePath } from '../routing/routing'
import type { Ref } from 'vue'
import type { Locale } from 'vue-i18n'
import type { I18nHeadMetaInfo, I18nHeadOptions, SeoAttributesOptions } from '#internal-i18n-types'
import type {
  RouteLocationAsPathGeneric,
  RouteLocationAsRelativeTypedI18n,
  RouteLocationResolvedI18n,
  RouteMap,
  RouteMapI18n,
} from 'vue-router'
import type { CompatRoute, I18nRouteMeta, RouteLocationGenericPath } from '../types'
import type { NuxtApp } from '#app'

export * from 'vue-i18n'
export * from './shared'
export type { NuxtLinkLocaleProps, NuxtLinkLocaleSlotProps, NuxtLinkLocaleSlots } from '../components/NuxtLinkLocale'

declare module '#app' {
  interface NuxtApp {
    $localePath: LocalePathFunction
    $localeRoute: LocaleRouteFunction
    $routeBaseName: RouteBaseNameFunction
    $switchLocalePath: SwitchLocalePathFunction
    /**
     * @deprecated will be removed in v11, use {@link useLocaleHead} instead
     */
    $localeHead: LocaleHeadFunction
    /**
     * @deprecated will be removed in v11, use {@link $routeBaseName} instead
     */
    $getRouteBaseName: RouteBaseNameFunction
  }
}

declare module 'vue' {
  interface ComponentCustomProperties {
    $localePath: LocalePathFunction
    $localeRoute: LocaleRouteFunction
    $routeBaseName: RouteBaseNameFunction
    $switchLocalePath: SwitchLocalePathFunction
    /**
     * @deprecated will be removed in v11, use {@link useLocaleHead} instead
     */
    $localeHead: LocaleHeadFunction
    /**
     * @deprecated will be removed in v11, use {@link $routeBaseName} instead
     */
    $getRouteBaseName: RouteBaseNameFunction
  }
}

/**
 * Used to set i18n params for the current route.
 *
 * @params params - an object with {@link Locale} keys with localized parameters
 */
export type SetI18nParamsFunction = (params: I18nRouteMeta) => void

/**
 * Returns a {@link SetI18nParamsFunction} used to set i18n params for the current route.
 *
 * @param seo - An {@link SeoAttributesOptions} object.
 */
export function useSetI18nParams(seo?: SeoAttributesOptions, nuxtApp: NuxtApp = useNuxtApp()): SetI18nParamsFunction {
  const common = useComposableContext(nuxtApp)
  // inside a page `useRoute()` is the route that page renders, it stays put while the page is being left
  const route = getCurrentInstance()?.appContext.app.$nuxt === nuxtApp ? useRoute() : undefined
  return _useSetI18nParams(common, seo, undefined, route === nuxtApp._route ? undefined : route)
}

/**
 * Returns localized head properties for locale-related aspects.
 *
 * @param options - An {@link I18nHeadOptions} object.
 */
export type LocaleHeadFunction = (options: I18nHeadOptions) => I18nHeadMetaInfo

/**
 * Returns localized head properties for locale-related aspects.
 *
 * @param options - An {@link I18nHeadOptions} object
 * @returns A ref with localized {@link I18nHeadMetaInfo | head properties}.
 */
export function useLocaleHead(
  { dir = true, lang = true, seo = true }: I18nHeadOptions = {},
  nuxtApp: NuxtApp = useNuxtApp(),
): Ref<I18nHeadMetaInfo> {
  const common = useComposableContext(nuxtApp)
  if (common.strictSeo) {
    throw new Error(
      'Strict SEO mode is enabled, `useLocaleHead` should not be used as localized head tags are handled internally by `@nuxtjs/i18n`',
    )
  }
  common.seoSettings = { dir, lang, seo }
  const head = _useLocaleHead(common, common.seoSettings as Required<I18nHeadOptions>)

  if (import.meta.client) {
    watch(head, () => (common.metaState = head.value))
  }
  common.metaState = head.value

  return head
}

/**
 * NOTE: regarding composables accepting narrowed route arguments
 * route path string autocompletion is disabled as this can break depending on `strategy`,
 * path objects stay `RouteLocationAsPathGeneric` (plain string path) for the same reason.
 * The relative form uses the `RouteLocationAsRelativeTypedI18n` interface instead of the
 * `RouteLocationAsRelativeI18n` conditional alias, matching vue-router's `resolve()`, so
 * `Name` is inferred from the `name` property and name/params narrowing works (#3962).
 */
type RouteLocationI18nInput<Name extends keyof RouteMapI18n = keyof RouteMapI18n> =
  | Name
  | RouteLocationAsRelativeTypedI18n<RouteMapI18n, Name>
  | RouteLocationAsPathGeneric

/**
 * Resolves the route base name for the given route.
 *
 * @param route - a route name or route object.
 *
 * @returns Route base name without localization suffix or `undefined` if no name was found.
 */
export type RouteBaseNameFunction = <Name extends keyof RouteMap = keyof RouteMap>(
  route: Name | RouteLocationGenericPath,
) => keyof RouteMapI18n | undefined

/**
 * Returns a {@link RouteBaseNameFunction} used get the base name of a route.
 * @example
 * ```ts
 * const routeBaseName = useRouteBaseName()
 * routeBaseName(route.value) // about-us
 * routeBaseName('about-us__nl') // about-us
 * ```
 */
export function useRouteBaseName(nuxtApp: NuxtApp = useNuxtApp()): RouteBaseNameFunction {
  const common = useComposableContext(nuxtApp)
  return (route) => {
    if (route == null) { return }
    return common.getRouteBaseName(route) || undefined
  }
}

/**
 * Resolves a localized path for the given route.
 *
 * @param route - a route name or route object.
 * @param locale - (default: current locale).
 *
 * @returns Returns the localized path for the given route.
 */
export type LocalePathFunction = <Name extends keyof RouteMapI18n = keyof RouteMapI18n>(
  route: RouteLocationI18nInput<Name>,
  locale?: Locale,
) => string

/**
 * Returns a {@link LocalePathFunction} used to resolve a localized path.
 * @example
 * ```ts
 * const localePath = useLocalePath()
 * localePath('about-us', 'nl') // /nl/over-ons
 * localePath({ name: 'about-us' }, 'nl') // /nl/over-ons
 * ```
 */
export function useLocalePath(nuxtApp: NuxtApp = useNuxtApp()): LocalePathFunction {
  const common = useComposableContext(nuxtApp)
  return (route, locale) => localePath(common, route as CompatRoute, locale)
}

/**
 * Resolves a localized route object for the given route.
 *
 * @param route - a route name or route object.
 * @param locale - (default: current locale).
 *
 * @returns A route or `undefined` if no route was resolved.
 */
export type LocaleRouteFunction = <Name extends keyof RouteMapI18n = keyof RouteMapI18n>(
  route: RouteLocationI18nInput<Name>,
  locale?: Locale,
) => RouteLocationResolvedI18n<Name> | undefined

/**
 * Returns a {@link LocaleRouteFunction} used to resolve localized route objects.
 */
export function useLocaleRoute(nuxtApp: NuxtApp = useNuxtApp()): LocaleRouteFunction {
  const common = useComposableContext(nuxtApp)
  return (route, locale) => localeRoute(common, route as CompatRoute, locale)
}

/**
 * Resolves a localized variant of the current path.
 *
 * @param locale - (default: current locale).
 */
export type SwitchLocalePathFunction = (locale: Locale) => string

/**
 * Returns a {@link SwitchLocalePathFunction} used to resolve a localized variant of the current path.
 * @example
 * ```ts
 * const switchLocalePath = useSwitchLocalePath()
 * switchLocalePath('en') // /about
 * switchLocalePath('nl') // /nl/over-ons
 * ```
 */
export function useSwitchLocalePath(nuxtApp: NuxtApp = useNuxtApp()): SwitchLocalePathFunction {
  const common = useComposableContext(nuxtApp)
  return (locale) => {
    const path = switchLocalePath(common, locale)
    // the hash never reaches the server, it is left out until the server rendered html is hydrated (#3701)
    return path.includes('#') && common.hydrating.value ? withoutFragment(path) : path
  }
}

/**
 * Return the browser locale based on `navigator.languages` (client-side) or `accept-language` header (server-side).
 *
 * @returns the browser locale or `null` if none detected.
 */
export function useBrowserLocale(nuxtApp: NuxtApp = useNuxtApp()): string | null {
  return (nuxtApp || useNuxtApp()).$i18n.getBrowserLocale() || null
}

/**
 * Returns the locale cookie based on `document.cookie` (client-side) or `cookie` header (server-side).
 *
 * @returns a ref with the detected cookie or an empty string if none is detected or if `detectBrowserLanguage.useCookie` is disabled.
 */
export function useCookieLocale(nuxtApp: NuxtApp = useNuxtApp()): Ref<string> {
  const locale: Ref<string> = ref('')
  const nuxt = nuxtApp || useNuxtApp()
  const detect = nuxt.$config.public.i18n.detectBrowserLanguage

  if (!detect || !detect.useCookie) {
    return locale
  }
  const locales = useComposableContext(nuxt).getLocales()
  const code = useCookie(detect.cookieKey).value
  if (code && locales.some(x => x.code === code)) {
    locale.value = code
  }

  return locale
}

/**
 * Vue I18n's `useI18n`, explaining where it can be called during development
 */
export const useI18n = ((options?: Parameters<typeof _useI18n>[0]) => {
  if (import.meta.dev && !getCurrentInstance()) {
    // internal, Nuxt sets this to the path of the running middleware during development
    const middleware = tryUseNuxtApp()?._processingMiddleware
    const where = typeof middleware === 'string'
      ? `while running route middleware \`${middleware}\``
      : '(e.g. in a store, route middleware or plugin)'
    const error = new Error(
      `[nuxt-i18n] \`useI18n()\` was called outside of a component \`setup\` function ${where}, `
      + 'use `useNuxtApp().$i18n` instead. Learn more: https://i18n.nuxtjs.org/docs/getting-started/usage#usage-outside-of-components',
    )
    // start the trace at the caller
    Error.captureStackTrace?.(error, useI18n)
    throw error
  }
  return _useI18n(options)
}) as typeof _useI18n

const warnRuntimeUsage = (method: string) =>
  console.warn(
    method
    + '() is a compiler-hint helper that is only usable inside '
    + 'the script block of a single file component. Its arguments should be '
    + 'compiled away and passing it at runtime has no effect.',
  )

/**
 * The i18n custom route for page components
 */
export interface I18nRoute {
  /**
   * Customize page component routes per locale, you can specify static and dynamic paths.
   */
  paths?: Partial<Record<Locale, `/${string}`>>
  /**
   * Locales in which the page component should be localized.
   */
  locales?: Locale[]
}

/**
 * Define custom route for page component
 *
 * @param route - The custom route
 *
 * @deprecated will be removed in v11, use `definePageMeta({ i18n })` instead
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function defineI18nRoute(route: I18nRoute | false): void {
  if (import.meta.dev) {
    warnRuntimeUsage('defineI18nRoute')
  }
}

/**
 * Register translation keys for preloading
 *
 * This is used to track keys to include in the preloaded messages which
 * otherwise would not be included during SSR.
 *
 * Examples of keys to register are dynamically or conditionally rendered translations (e.g. inside `v-if` or using computed keys).
 *
 * @param keys - The translation keys to preload
 *
 * @example
 * ```ts
 * useI18nPreloadKeys(['my-dynamic-key', 'nested.dynamic.key'])
 * ```
 */
export function useI18nPreloadKeys(keys: string[]): void {
  if (import.meta.server && __I18N_STRIP_UNUSED__) {
    const ctx = useRequestEvent()?.context?.nuxtI18n
    if (ctx == null) {
      console.warn('useI18nPreloadKeys(): `nuxtI18n` server context is accessible.')
      return
    }

    const locale = useComposableContext(useNuxtApp()).getLocale()
    if (!locale) {
      console.warn('useI18nPreloadKeys(): Could not resolve locale during server-side render.')
      return
    }

    const composer = getComposer(useNuxtApp()._nuxtI18n.vueI18n)
    const postTranslation = composer.getPostTranslationHandler()
    // translating tracks the messages a message links to
    const trackLinked = (message: unknown) => {
      if (isObject(message) && !isMessageAST(message)) {
        Object.values(message).forEach(trackLinked)
        return
      }
      try {
        composer.rt(message as string, {}, { missingWarn: false, fallbackWarn: false })
      } catch {
        // a message function can expect parameters which are only known when it is rendered
      }
    }

    composer.setPostTranslationHandler(null)
    // looking a key up tracks it in every locale it can fall back to
    keys.forEach(key => trackLinked(composer.tm(key)))
    composer.setPostTranslationHandler(postTranslation)
  }
}
