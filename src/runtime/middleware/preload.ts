import { defineNuxtRouteMiddleware, useNuxtApp } from '#imports'
import { detectLocale } from '../utils'

/** Loads the complete messages before leaving the rendered page, the middleware of the app can already translate */
export default defineNuxtRouteMiddleware(async (to, from) => {
  const nuxt = useNuxtApp()
  const ctx = nuxt._nuxtI18n
  const locale = ctx.getLocale()
  if (import.meta.server || to.path === from.path || nuxt.payload.nuxtI18n?.locale !== locale || ctx.loaded.get(locale)) { return }

  // switching to another locale loads its messages, `skipSettingLocaleOnNavigate` first renders the page with the current ones
  if (!__I18N_ROUTING__ || ctx.config.skipSettingLocaleOnNavigate || detectLocale(nuxt, to) === locale) { await ctx.loadMessages(locale) }
})
