import { defineNuxtRouteMiddleware, useNuxtApp } from '#imports'
import { detectLocale } from '../utils'

/** Loads the complete messages before leaving the rendered page, ahead of the middleware of the app since that can translate */
export default defineNuxtRouteMiddleware(async (to, from) => {
  const nuxt = useNuxtApp()
  const ctx = nuxt._nuxtI18n
  const locale = nuxt.payload.nuxtI18n?.locale
  if (import.meta.server || !locale || to.path === from.path || ctx.loaded.has(locale)) { return }

  // switching to another locale loads its messages
  if (ctx.getLocale() === locale && (!__I18N_ROUTING__ || detectLocale(nuxt, to) === locale)) {
    await ctx.loadMessages(locale)
  }
})
