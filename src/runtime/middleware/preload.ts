import { withoutFragment } from 'ufo'
import { defineNuxtRouteMiddleware, useNuxtApp } from '#imports'
import { useNuxtI18nContext } from '../context'
import { detectLocale } from '../utils'

/**
 * Loads the complete messages before navigating away from a page with a subset of these, registered
 * ahead of the middleware of the app since that can translate as well
 */
export default defineNuxtRouteMiddleware((to, from) => {
  if (import.meta.server || !__I18N_STRIP_UNUSED__ || withoutFragment(to.fullPath) === withoutFragment(from.fullPath)) { return }

  const nuxt = useNuxtApp()
  const ctx = useNuxtI18nContext(nuxt)
  const locale = ctx.getLocale()
  // switching to another locale loads its messages, which the route middleware for this does when locales are routed
  if (!__I18N_ROUTING__ || detectLocale(nuxt, to) === locale) {
    return ctx.completeMessages(locale)
  }
})
