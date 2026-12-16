import { stringify } from 'devalue'
import {
  I18N_HANDLER_CACHE_PREFIX,
  type ServerEvent,
  defineI18nMiddleware,
  definePlugin,
  getRenderPath,
  getRequestURL,
  setCookie,
  useRuntimeConfig,
  useStorage,
} from '#i18n-server-runtime'
import { type I18nServerContext, initializeI18nContext, tryUseI18nContext } from './context'
import { createUserLocaleDetector } from './utils/locale-detector'
import messageKeys from '#internal/i18n-message-keys.mjs'
import { escapeHtmlAttr, resolveRootRedirect, useI18nDetection } from '../shared/utils'
import { hasMessage, pickNested, trackKeys } from './utils/messages-utils'
import { isSupportedLocale, resolveDefaultLocale } from '../shared/locales'
import { setupVueI18nOptions } from '../shared/vue-i18n'
import { joinURL, parsePath } from 'ufo'
// @ts-expect-error virtual file
import { appId } from '#internal/nuxt.config.mjs'
import { localeDetector } from '#internal/i18n-locale-detector.mjs'
import { isFunction } from '@intlify/shared'

import type { CoreOptions } from '@intlify/core'
import type { I18nPublicRuntimeConfig } from '#internal-i18n-types'
import { useDetectors } from '../shared/detection'
import { domainForHost, domainFromLocale, getDomainLocales, normalizeDomain } from '../shared/domain'
import { isExistingNuxtRoute, matchLocalized } from '../shared/matching'
import { createRedirectResolver } from './utils/redirect'

export default definePlugin(async (hooks) => {
  const runtimeI18n = useRuntimeConfig().public.i18n as unknown as I18nPublicRuntimeConfig
  const rootRedirect = resolveRootRedirect(runtimeI18n.rootRedirect)
  const _defaultLocale: string = runtimeI18n.defaultLocale || ''

  const detection = useI18nDetection(runtimeI18n)
  const cookieOptions = {
    path: '/',
    domain: detection.cookieDomain || undefined,
    maxAge: 60 * 60 * 24 * 365,
    sameSite: 'lax' as const,
    secure: detection.cookieSecure,
  }

  const legacyBaseUrl = isFunction(runtimeI18n.baseUrl)

  // a redirect stays on the host it was requested on: the configured origin of the current host
  // under domains, relative otherwise. Resolving it from `defaultLocale` sent a host serving no
  // default locale to that locale's domain, and `baseUrl` would send staging to production
  const baseUrlGetter = (event: ServerEvent): string => {
    if (__I18N_DOMAINS__ && !legacyBaseUrl) {
      return domainForHost(runtimeI18n.domainLocales, getRequestURL(event)) || ''
    }
    return ''
  }

  const resolveRedirectPath = createRedirectResolver({
    detection,
    rootRedirect,
    redirectStatusCode: runtimeI18n.redirectStatusCode,
    matchLocalized,
    strategy: __I18N_STRATEGY__,
    routing: __I18N_ROUTING__,
    domains: __I18N_DOMAINS__,
  })

  /**
   * Redirect moving the request to the domain serving `locale`, with the path prefixed
   * for that domain's own default locale rather than the current one.
   */
  const resolveRelocation = (event: ServerEvent, locale: string, path: string) => {
    const url = getRequestURL(event)
    const origin = domainFromLocale(runtimeI18n.domainLocales, url, locale)
    const host = normalizeDomain(origin)
    // a target on the current host would redirect to itself
    if (!origin || host === url.host) { return }

    const relocated = matchLocalized(
      path,
      locale,
      resolveDefaultLocale(host, _defaultLocale, getDomainLocales(runtimeI18n.domainLocales)),
    )
    if (!relocated) { return }

    return { path: relocated, code: runtimeI18n.redirectStatusCode ?? 302, locale, origin }
  }

  // server components are rendered by their own handler, no other hook runs before their app does
  hooks.onRequest(async (event) => {
    if (parsePath(getRenderPath(event)).pathname.includes('/__nuxt_island/')) {
      await initializeI18nContext(event)
    }
  })

  hooks.onBeforeRender(async (event) => {
    // set up on first use, so requests that render no page (assets, server routes) skip it (#4144)
    const ctx = tryUseI18nContext(event) || await initializeI18nContext(event)
    if (!__I18N_SERVER_REDIRECT__) { return }

    const renderPath = getRenderPath(event)
    const detector = useDetectors(event, detection, runtimeI18n, __I18N_DOMAINS__ ? getRequestURL(event).host : '')
    const localeSegment = detector.route(renderPath)
    const pathLocale = (isSupportedLocale(localeSegment) && localeSegment) || undefined
    // `renderPath` has no `app.baseURL` and `parsePath` splits off the query string - so `path`
    // stays an absolute, base-free route path.
    const { pathname, search } = parsePath(renderPath)
    // a locale-prefixed root (`/ja`) leaves nothing behind the prefix, its route path is `/`
    const path = (pathLocale ? pathname.slice(pathLocale.length + 1) || '/' : pathname)

    // attempt to only run i18n detection for nuxt pages and i18n server routes
    if (!pathname.includes(__I18N_SERVER_ROUTE__) && !isExistingNuxtRoute(path)) {
      return
    }

    const resolved = resolveRedirectPath(
      renderPath,
      path,
      pathLocale,
      ctx.vueI18nOptions!.defaultLocale,
      detector,
      __I18N_DOMAINS__ ? locale => resolveRelocation(event, locale, path) : undefined,
    )
    if (resolved.path && (resolved.origin || resolved.path !== pathname)) {
      ctx.detectLocale = resolved.locale
      // a host-scoped cookie cannot reach a cross-domain redirect target, a spanning `cookieDomain` can
      detection.syncCookie && (!resolved.origin || detection.cookieDomain)
        && setCookie(event, detection.cookieKey, resolved.locale, cookieOptions)
      ctx.redirect = {
        // the resolved path is base-free (matched against base-free routes), re-add `app.baseURL`
        location: joinURL(
          resolved.origin || baseUrlGetter(event),
          useRuntimeConfig(event).app.baseURL,
          resolved.path + search,
        ),
        status: resolved.code,
      }
      return ctx.redirect
    }
  })

  hooks.onRenderHTML((htmlContext, event) => {
    const ctx = tryUseI18nContext(event)
    if (__I18N_PRELOAD__ && ctx && Object.keys(ctx.messages).length) {
      const missing = __I18N_STRIP_UNUSED__ ? stripMessages(ctx) : []
      const { payload, dropped } = stringifyMessages(ctx.messages)
      if (payload != null) {
        const covered = ctx.preloadedLocale && !dropped
          ? ` data-locale="${ctx.preloadedLocale}" data-missing="${escapeHtmlAttr(JSON.stringify(missing))}"`
          : ''
        htmlContext.bodyAppend.unshift(
          `<script type="application/json" data-nuxt-i18n="${appId}"${covered}>${payload}</script>`,
        )
      }
    }

    if (__I18N_STRICT_SEO__) {
      const raw = JSON.stringify(ctx?.slp ?? {})
      const safe = raw
        .replace(/</g, '\\u003c')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029')
      htmlContext.head.push(`<script type="application/json" data-nuxt-i18n-slp="${appId}">${safe}</script>`)
    }
  })

  // nitro does not await plugins, so a slow cache must not hold up anything else here
  void clearHandlerCache()

  // enable server-side translations and user locale-detector
  if (localeDetector != null) {
    const options = await setupVueI18nOptions(_defaultLocale)
    const i18nMiddleware = defineI18nMiddleware({
      ...(options as CoreOptions),
      locale: createUserLocaleDetector(options.locale, options.fallbackLocale),
    })

    hooks.onRequest(i18nMiddleware.onRequest)
    hooks.onAfterResponse(i18nMiddleware.onAfterResponse)
  }
})

/**
 * Attempt to clear cache for i18n handlers on startup
 */
async function clearHandlerCache() {
  try {
    const cacheStorage = useStorage('cache')
    const cachedKeys = await cacheStorage.getKeys(I18N_HANDLER_CACHE_PREFIX)
    await Promise.all(cachedKeys.map(key => cacheStorage.removeItem(key)))
  } catch {
    // no-op
  }
}

/**
 * Keeps only the messages the page uses or can reach, returns the keys which do not have a message -
 * loading the complete messages would not resolve these either
 */
function stripMessages(ctx: I18nServerContext): string[] {
  let missing: string[] = []
  if (ctx.preloadedLocale) {
    const chain = [ctx.preloadedLocale, ...(ctx.localeConfigs?.[ctx.preloadedLocale]?.fallbacks ?? [])]
    const keys = new Set(ctx.registeredKeys)
    for (const indexes of [messageKeys.shared, ...ctx.renderedModules.map(id => messageKeys.modules[id] ?? [])]) {
      for (const i of indexes) { keys.add(messageKeys.keys[i]!) }
    }
    trackKeys(keys, chain, ctx.messages, (key, locale) => ctx.trackKey(key, locale))
    for (const locale of chain) { ctx.trackMap[locale]?.forEach(key => keys.add(key)) }
    missing = Array.from(keys).filter(key => !chain.some(locale => hasMessage(ctx.messages[locale], key)))
  }

  const used: typeof ctx.messages = {}
  for (const locale of Object.keys(ctx.trackMap)) {
    if (!ctx.messages[locale]) { continue }
    used[locale] = pickNested(Array.from(ctx.trackMap[locale]!), ctx.messages[locale]) as unknown as Record<string, string>
  }
  ctx.messages = used
  return missing
}

/**
 * Drops only the locales `devalue` cannot carry - a message function the build missed (#3880) would
 * otherwise cost every locale its payload. The whole tree is tried first, so it usually costs one pass.
 */
function stringifyMessages(messages: Record<string, unknown>): { payload?: string, dropped: boolean } {
  try {
    return { payload: stringify(messages), dropped: false }
  } catch {
    const safe: Record<string, unknown> = {}
    for (const locale of Object.keys(messages)) {
      try {
        stringify(messages[locale])
        safe[locale] = messages[locale]
      } catch (e) {
        console.warn(`[nuxt-i18n] Dropped locale "${locale}" from the preload payload`, e)
      }
    }
    try {
      return { payload: stringify(safe), dropped: true }
    } catch (e) {
      console.warn('[nuxt-i18n] Could not serialize the preload payload', e)
      return { dropped: true }
    }
  }
}
