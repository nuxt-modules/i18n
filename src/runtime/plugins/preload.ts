import { parse } from 'devalue'
import { unref } from 'vue'
import { defineNuxtPlugin } from '#app'
import { localeCodes, localeLoaders } from '#build/i18n-options.mjs'
import { getLocaleMessagesMergedCached } from '../shared/messages'
import { type NuxtI18nContext, isPrerenderable, useLocaleConfigs, useNuxtI18nContext, useResolvedLocale } from '../context'

import type { Composer, DefineLocaleMessage, LocaleMessages, VueI18n } from 'vue-i18n'
import type { NuxtApp } from '#app'

export default defineNuxtPlugin({
  name: 'i18n:plugin:preload',
  dependsOn: ['i18n:plugin'],
  async setup(nuxt) {
    if (!__I18N_PRELOAD__) { return }
    const ctx = useNuxtI18nContext(nuxt)

    if (import.meta.server) {
      // dispatches per locale, reading the endpoint in-process rather than over `$fetch`
      for (const locale of localeCodes) {
        await ctx.loadMessages(locale)
      }

      const serverI18n = nuxt.ssrContext?.event.context.nuxtI18n
      // set server context messages
      if (serverI18n) {
        const msg = unref(ctx.vueI18n.global.messages) as LocaleMessages<DefineLocaleMessage>
        serverI18n.messages ??= {}
        for (const k in msg) {
          // the client loads these from their own chunk and discards the payload copy, which
          // `devalue` could not carry anyway - one message function fails the whole payload
          serverI18n.messages[k] = __I18N_UNDELIVERABLE_LOCALES__.includes(k) ? {} : msg[k]!
        }
      }
    }

    if (import.meta.client) {
      const hasPayload = await mergePayloadMessages(ctx, ctx.vueI18n.global, nuxt)

      /**
       * Ensure complete messages are loaded before switching page for the first time
       * in case preloaded messages are a subset due to unused key stripping
       */
      if (hasPayload && __I18N_STRIP_UNUSED__) {
        const unsub = nuxt.$router.beforeResolve(async (to, from) => {
          if (to.path === from.path) { return }
          await ctx.loadMessages(ctx.getLocale())
          unsub()
        })
      }
    }
  },
})

/**
 * Merge preloaded messages from serialized messages payload, returns whether there was one
 */
async function mergePayloadMessages(ctx: NuxtI18nContext, i18n: Composer | VueI18n, nuxt: NuxtApp) {
  const content = document.querySelector(`[data-nuxt-i18n="${nuxt._id}"]`)?.textContent

  const preloadedMessages: LocaleMessages<DefineLocaleMessage> = content && parse(content)
  const preloadedKeys = Object.keys(preloadedMessages || {})

  if (!preloadedKeys.length) { return false }

  const prerendered = !!nuxt.payload.prerenderedAt
  const localeConfigs = useLocaleConfigs().value
  // a stripped payload only covers the locale the server rendered, a cached page can resolve another one here
  const covered = __I18N_STRIP_UNUSED__ && !prerendered ? [useResolvedLocale().value || ctx.getLocale()] : preloadedKeys
  const merged = new Set<string>()
  for (const locale of preloadedKeys) {
    if (ctx.usesRuntimeLoaders(locale)) { continue }
    const messages = preloadedMessages[locale]
    if (messages) {
      i18n.mergeLocaleMessage(locale, messages)
      // a prerendered page holds a build-time snapshot of a dynamic locale, the live messages replace it
      if (!prerendered || isPrerenderable(locale)) { merged.add(locale) }
    }
  }

  // the payload of a locale behind runtime loaders holds whatever the build resolved, so its
  // messages are loaded again here - one failing locale should not discard the others
  const reloaded = preloadedKeys.filter(locale => ctx.usesRuntimeLoaders(locale))
  const results = await Promise.allSettled(reloaded.map(x => getLocaleMessagesMergedCached(x, localeLoaders[x])))
  results.forEach((result, i) => {
    if (result.status === 'fulfilled') {
      i18n.mergeLocaleMessage(reloaded[i]!, result.value)
      merged.add(reloaded[i]!)
    } else {
      console.warn(`Failed to load messages for locale "${reloaded[i]}"`, result.reason)
    }
  })

  for (const locale of covered) {
    const chain = [locale, ...(localeConfigs?.[locale]?.fallbacks ?? [])]
    if (chain.every(x => merged.has(x) || !localeCodes.includes(x))) {
      ctx.preloaded.add(locale)
    }
  }

  return true
}
