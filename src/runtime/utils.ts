import { navigateTo, useRequestEvent, useRequestURL } from '#imports'
import { localePath, switchLocalePath } from './routing/routing'
import { createNavigationResolver } from './routing/navigation'
import { useNuxtI18nContext } from './context'
import { useComposableContext } from './composable-context'
import { isSupportedLocale } from './shared/locales'
import { createLocaleDetector, useDetectors } from './shared/detection'
import { useI18nDetection, useRuntimeI18n, warnDeprecated } from './shared/utils'
import { resolveLocaleReach } from './shared/domain'

import type { Locale } from 'vue-i18n'
import type { NuxtApp } from '#app'
import type { CompatRoute } from './types'

export async function loadAndSetLocale(nuxtApp: NuxtApp, locale: Locale): Promise<string> {
  const ctx = useNuxtI18nContext(nuxtApp)
  const oldLocale = ctx.getLocale()

  // skip if locale is already set and there is no pending locale change to a different locale
  const pending = ctx.pendingSwitch || (ctx.vueI18n.__pendingLocale && ctx.vueI18n.__pendingLocale !== locale)
  // without routing nothing else loads the messages of the current locale again after a failure
  const retry = !__I18N_ROUTING__ && ctx.loaded.get(locale) === false
  if (locale === oldLocale && !ctx.initial && !retry && !pending) {
    return locale
  }

  // set before the hook, which can finish in another order as well
  const request = !__I18N_ROUTING__ && isSupportedLocale(locale) ? Symbol() : undefined
  if (request) { ctx.pendingSwitch = request }

  const data = { oldLocale, newLocale: locale, initialSetup: ctx.initial, context: nuxtApp }
  if (import.meta.dev) {
    Object.defineProperty(data, 'context', {
      enumerable: true,
      get() {
        warnDeprecated('`context` in `i18n:beforeLocaleSwitch`', '`useNuxtApp()` outside of the hook')
        return nuxtApp
      },
    })
  }
  let override = (await nuxtApp.callHook('i18n:beforeLocaleSwitch', data)) as string | undefined
  if (override != null && import.meta.dev) {
    console.warn('[nuxt-i18n] Do not return in `i18n:beforeLocaleSwitch`, mutate `data.newLocale` instead.')
  }
  override ??= data.newLocale

  if (isSupportedLocale(override)) {
    locale = override
  }

  if (!__I18N_PRELOAD__ || !ctx.isInitialLoad() || nuxtApp.payload.nuxtI18n?.locale !== locale) {
    await ctx.loadMessages(locale)
  }
  if (request) {
    if (ctx.pendingSwitch !== request) { return locale }
    ctx.pendingSwitch = undefined
  }
  await ctx.setLocaleSuspend(locale)

  return locale
}

/** Only domains resolve anything from the host */
const getHost = () => (__I18N_DOMAINS__ ? useRequestURL({ xForwardedHost: true }).host : '')

export function detectLocale(nuxtApp: NuxtApp, route: string | CompatRoute): string {
  const runtimeI18n = useRuntimeI18n(nuxtApp)
  const detectConfig = useI18nDetection(runtimeI18n)
  const detectors = useDetectors(useRequestEvent(nuxtApp), detectConfig, runtimeI18n, getHost())
  const ctx = useNuxtI18nContext(nuxtApp)
  const detect = createLocaleDetector({
    detection: detectConfig,
    routing: __I18N_ROUTING__,
    domains: __I18N_DOMAINS__,
  })

  return detect(detectors, route, ctx.initial) || ctx.getLocale() || ctx.getDefaultLocale() || ''
}

export function navigate(nuxtApp: NuxtApp, to: CompatRoute, locale: string) {
  if (!__I18N_ROUTING__) { return }

  const ctx = useNuxtI18nContext(nuxtApp)
  const _ctx = useComposableContext(nuxtApp)
  const runtimeI18n = useRuntimeI18n(nuxtApp)
  const host = getHost()
  const detectors = useDetectors(useRequestEvent(nuxtApp), useI18nDetection(runtimeI18n), runtimeI18n, host)
  const resolve = createNavigationResolver({
    localeReach: __I18N_DOMAINS__
      ? locale => resolveLocaleReach(_ctx.getLocales(), host, locale)
      : undefined,
    rootRedirect: ctx.rootRedirect,
    redirectStatusCode: ctx.redirectStatusCode,
    localePath: (path, locale) => localePath(_ctx, path, locale),
    switchLocalePath: (locale, route) => switchLocalePath(_ctx, locale, route),
    routeLocale: route => detectors.route(route),
    hasRoute: name => _ctx.router.hasRoute(name),
    getLocaleCodes: () => _ctx.getLocales().map(locale => locale.code),
    strategy: __I18N_STRATEGY__,
    compactRoutes: __I18N_COMPACT_ROUTES__,
  })

  const resolved = resolve(to, locale, !!ctx.vueI18n.__pendingLocale && !!nuxtApp._processingMiddleware)
  if (resolved) {
    return navigateTo(resolved.path, { redirectCode: resolved.code, external: resolved.external })
  }
}
