import { parse } from 'devalue'
import { computed, unref } from 'vue'
import { defineNuxtPlugin } from '#app'
import { localeCodes, localeLoaders } from '#build/i18n-options.mjs'
import { getLocaleMessagesMergedCached } from '../shared/messages'
import { getComposer } from '../compatibility'
import { type NuxtI18nContext, isPrerenderable, useLocaleConfigs, useNuxtI18nContext } from '../context'

import type { Composer, DefineLocaleMessage, LocaleMessages, VueI18n } from 'vue-i18n'
import type { NuxtApp } from '#app'

export default defineNuxtPlugin({
  name: 'i18n:plugin:preload',
  dependsOn: ['i18n:plugin'],
  async setup(nuxt) {
    if (!__I18N_PRELOAD__) { return }
    const ctx = useNuxtI18nContext(nuxt)

    if (import.meta.server) {
      const serverI18n = nuxt.ssrContext?.event.context.nuxtI18n
      const failed = new Set<string>()
      // dispatches per locale, reading the endpoint in-process rather than over `$fetch`
      for (const locale of localeCodes) {
        if (!await ctx.loadMessages(locale)) { failed.add(locale) }
      }
      if (!serverI18n) { return }

      // nitro does not know the fallbacks of an app-context config (#4150)
      const localeConfigs = useLocaleConfigs()
      let tracked = true
      if (__I18N_STRIP_UNUSED__) {
        // keys looked up before switching are not tracked for the new locale
        nuxt.hook('i18n:localeSwitched', () => { tracked &&= !Object.keys(serverI18n.trackMap).length })
        // neither are messages read without a key
        onMessagesRead(getComposer(ctx.vueI18n), () => { tracked = false })
      }

      nuxt.hook('app:rendered', () => {
        serverI18n.renderedModules = [...((nuxt.ssrContext as { modules?: Set<string> }).modules ?? [])]
        // the page an error recovers to needs other messages than the error page
        const locale = ctx.getLocale()
        if (tracked && !nuxt.payload.error && !failed.has(locale)) {
          serverI18n.preloadedLocales = [locale, ...(localeConfigs.value?.[locale]?.fallbacks ?? [])]
        }
        const messages = unref(ctx.vueI18n.global.messages) as LocaleMessages<DefineLocaleMessage>
        for (const k in messages) {
          if (failed.has(k)) { continue }
          // the client loads these from their own chunk and discards the payload copy, which
          // `devalue` could not carry anyway - one message function fails the whole payload
          serverI18n.messages[k] = __I18N_UNDELIVERABLE_LOCALES__.includes(k) ? {} : messages[k]!
        }
      })
    }

    if (import.meta.client) {
      await mergePayloadMessages(ctx, ctx.vueI18n.global, nuxt)

      // the client can replace a page with its error page without navigating
      if (__I18N_STRIP_UNUSED__) {
        nuxt.hook('app:error', async () => { await ctx.completeMessages(ctx.getLocale()) })
      }
    }
  },
})

/** Calls back when the app reads messages from the composer directly */
function onMessagesRead(composer: Composer, callback: () => void) {
  const { messages, getLocaleMessage } = composer
  // `const { t, ...rest } = useI18n()` accesses the property without reading messages
  const read = computed(() => (callback(), messages.value))
  Object.defineProperty(composer, 'messages', { get: () => read })
  composer.getLocaleMessage = ((locale: string) => (callback(), getLocaleMessage(locale))) as typeof getLocaleMessage
}

/**
 * Merge preloaded messages from serialized messages payload
 */
async function mergePayloadMessages(ctx: NuxtI18nContext, i18n: Composer | VueI18n, nuxt: NuxtApp) {
  const script = document.querySelector<HTMLElement>(`[data-nuxt-i18n="${nuxt._id}"]`)
  if (!script?.textContent) { return }

  const preloadedMessages: LocaleMessages<DefineLocaleMessage> = parse(script.textContent)
  for (const key of JSON.parse(script.dataset.missing || '[]')) { ctx.missingKeys.add(key) }
  // empty when the page does not use messages
  const preloadedKeys = Object.keys(preloadedMessages)

  const prerendered = !!nuxt.payload.prerenderedAt
  const localeConfigs = useLocaleConfigs().value
  // a stripped payload only covers the locale the server rendered, a cached page can resolve another one here
  const covered = __I18N_STRIP_UNUSED__ ? (script.dataset.locale ? [script.dataset.locale] : []) : preloadedKeys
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
    // the server leaves out the locales it did not use
    if (chain.every(x => merged.has(x) || (__I18N_STRIP_UNUSED__ ? !preloadedKeys.includes(x) : !localeCodes.includes(x)))) {
      ctx.preloaded.add(locale)
    }
  }
}
