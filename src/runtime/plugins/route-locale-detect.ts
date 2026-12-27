import { useNuxtI18nContext, useResolvedLocale } from '../context'
import { detectLocale, loadAndSetLocale, navigate } from '../utils'
import { isLocaleSwitch } from '../routing/routing'
import { resolveLocaleReach } from '../shared/domain'
import { getRouter } from '../composable-context'
import { getLocaleFromRouteName } from '#i18n-kit/routing'
import { isSamePath } from 'ufo'
import { addRouteMiddleware, createError, defineNuxtPlugin, defineNuxtRouteMiddleware, navigateTo, showError, useRequestURL } from '#imports'

export default defineNuxtPlugin({
  name: 'i18n:plugin:route-locale-detect',
  dependsOn: ['i18n:plugin', 'i18n:plugin:preload'],
  async setup(nuxt) {
    const ctx = useNuxtI18nContext(nuxt)

    // skips rendering a page the server has already redirected
    const serverRedirect = import.meta.server && __I18N_SERVER_REDIRECT__
      ? nuxt.ssrContext?.event.context.nuxtI18n?.redirect
      : undefined
    if (serverRedirect) {
      await nuxt.runWithContext(() =>
        navigateTo(serverRedirect.location, { external: true, redirectCode: serverRedirect.status }),
      )
      return
    }

    const resolvedLocale = useResolvedLocale()
    await nuxt.runWithContext(() =>
      loadAndSetLocale(
        nuxt,
        (ctx.initial && resolvedLocale.value) || detectLocale(nuxt, nuxt.$router.currentRoute.value),
      ),
    )

    // without a prefix every domain matches the route paths of all locales (#3226)
    if (__I18N_DOMAINS__ && __I18N_STRATEGY__ === 'no_prefix') {
      addRouteMiddleware(
        'i18n-host-routes',
        defineNuxtRouteMiddleware((to) => {
          const host = useRequestURL({ xForwardedHost: true }).host
          const locale = getLocaleFromRouteName(String(to.name))
          // the routes of the host's default locale are ordered first and match the paths it shares
          if (locale === ctx.getDefaultLocale() || resolveLocaleReach(ctx.getLocales(), host, locale) !== 'other-domain') { return }
          return createError({
            statusCode: 404,
            statusMessage: `Page not found: ${to.fullPath}`,
            data: { path: to.fullPath },
            fatal: true,
          })
        }),
        { global: true },
      )
    }

    // no pages, no prefixes or redirected by the server - do not register route middleware
    if (!__I18N_ROUTING__ || (import.meta.server && __I18N_SERVER_REDIRECT__)) {
      ctx.initial = false
      return
    }

    const preserveScroll = ctx.config.experimental.preserveScrollOnLocaleSwitch
    const replacements = new WeakMap<object, string>()
    let navigationId = 0

    addRouteMiddleware(
      'locale-changing',
      defineNuxtRouteMiddleware(async (to, from) => {
        const id = ++navigationId
        const isCurrent = () => id === navigationId
        // Nuxt hydrates a prerendered page on its payload path and navigates to the address (query, hash)
        // afterwards, undoing a redirect made here - detection is left to that navigation
        const { path, prerenderedAt } = nuxt.payload
        ctx.deferred = ctx.initial && !ctx.deferred && !!prerenderedAt && !!path
          && to.fullPath !== from.fullPath && isSamePath(to.fullPath, path) && isSamePath(from.path, path)
        if (ctx.deferred) { return }

        const defer = (locale: string) => {
          const i18n = ctx.vueI18n
          if (ctx.config.skipSettingLocaleOnNavigate && i18n.__pendingLocale && !i18n.__pendingLocaleNavigation) {
            // Keep the last successful transition available until the new guards pass.
            replacements.set(to, locale)
            return
          }
          return ctx.setLocaleSuspend(locale, true, to.redirectedFrom ?? to)
        }
        const locale = await nuxt.runWithContext(() =>
          loadAndSetLocale(nuxt, detectLocale(nuxt, to), {
            defer: import.meta.client && !ctx.isInitialLoad() ? defer : undefined,
            isCurrent,
          }),
        )
        if (!isCurrent()) { return }

        ctx.initial = false

        // a page's own `scrollToTop` wins
        if (preserveScroll && to.meta.scrollToTop == null && isLocaleSwitch(ctx.composableCtx, to, from)) {
          to.meta.scrollToTop = false
        }

        return nuxt.runWithContext(() => navigate(nuxt, to, locale))
      }),
      { global: true },
    )

    if (import.meta.client) {
      const router = getRouter(nuxt)
      router.onError((_error, to) => {
        if (ctx.vueI18n.__pendingLocaleNavigation === (to.redirectedFrom ?? to)) {
          ctx.vueI18n.__cancelPendingLocalePromise?.()
        }
      })
      router.afterEach((to, _from, failure) => {
        const vueI18n = ctx.vueI18n
        const replacement = replacements.get(to)
        if (!failure && replacement !== undefined) {
          void ctx.setLocaleSuspend(replacement, true)
          return
        }
        // A redirect to the current route skips middleware and completes as a duplicate.
        if (vueI18n.__pendingLocaleNavigation !== (to.redirectedFrom ?? to)) { return }

        if (failure) {
          vueI18n.__cancelPendingLocalePromise?.()
          return
        }

        // left pending so the app can finalize it after the page transition
        if (ctx.config.skipSettingLocaleOnNavigate) {
          vueI18n.__pendingLocaleNavigation = undefined
          return
        }

        void nuxt.runWithContext(() => vueI18n.__resolvePendingLocalePromise?.())
          ?.catch(error => nuxt.runWithContext(() => showError(error)))
      })
    }
  },
})
