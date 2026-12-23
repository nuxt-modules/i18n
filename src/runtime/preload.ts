import { resolveValue } from '@intlify/core-base'
import { getOwn } from '@intlify/shared'
import { toRaw } from 'vue'
import { createI18n } from 'vue-i18n'
import messageKeys from '#build/i18n-message-keys.mjs'
import { getComposer } from './compatibility'

import type { NuxtApp } from '#app'
import type { MessageResolver } from 'vue-i18n'
import type { ResolvedI18nOptions } from './shared/vue-i18n'

/** Messages by the key used to look these up, `null` when there is none */
type Lookups = Record<string, ReturnType<MessageResolver>>

declare module '#app' {
  interface NuxtPayload {
    /** `messages` is JSON, nuxt checks every value of an object when serializing it */
    nuxtI18n?: { locale: string, messages: string }
  }
}

/** Creates an instance which embeds the messages it looks up during SSR, the browser loads the others on demand */
export function createPreloadedI18n(nuxt: NuxtApp, options: ResolvedI18nOptions) {
  // the browser cannot tell whether a locale file replaces a message of the vue-i18n config
  // and vue-i18n nests the keys of `flatJson` when it installs messages, which embedded ones never are
  if (options.messageResolver || options.flatJson || Object.values(options.messages).some(x => Object.keys(x).length)) {
    delete nuxt.payload.nuxtI18n
    return createI18n(options)
  }
  if (import.meta.server) { return createRecordingI18n(nuxt, options) }
  return createI18n(nuxt.payload.nuxtI18n ? { ...options, messageResolver: createCompleter(nuxt, options) } : options)
}

function createRecordingI18n(nuxt: NuxtApp, options: ResolvedI18nOptions) {
  const recorded: Record<string, Lookups> = {}
  // resolvers receive the messages instead of the locale, these can also be those of another instance
  const lookups = new Map<unknown, Lookups>()
  const i18n = createI18n({
    ...options,
    messageResolver(message, key) {
      const value = resolveValue(message, key)
      const tree = toRaw(message)
      if (!lookups.has(tree)) {
        const all = messages.value as Record<string, unknown>
        const locale = Object.keys(all).find(x => toRaw(all[x]) === tree)
        lookups.set(tree, locale ? recorded[locale] ??= {} : {})
      }
      lookups.get(tree)![key] = value ?? getOwn(message as Lookups, key) ?? null
      return value
    },
  })

  const composer = getComposer(i18n)
  const { messages, getLocaleMessage, te } = composer
  // messages read without a key are not recorded, the context also reads these when created
  let readAll = false
  const onRead = () => { readAll ||= !!nuxt._nuxtI18n }
  Object.defineProperties(composer, {
    messages: { get: () => (onRead(), messages) },
    getLocaleMessage: { get: () => (onRead(), getLocaleMessage) },
  })

  nuxt.hook('app:rendered', ({ ssrContext }) => {
    const ctx = nuxt._nuxtI18n
    const locale = ctx.getLocale()
    // what the rendered components can show later, looking up a key records it
    const reachable = new Set([...ssrContext?.modules ?? []].flatMap(id => messageKeys.modules[id] ?? []))
    for (const i of reachable) { te(messageKeys.keys[i]!) }
    if (!readAll && ctx.loaded.get(locale) && !Object.keys(recorded).some(ctx.usesRuntimeLoaders)) {
      nuxt.payload.nuxtI18n = { locale, messages: JSON.stringify(recorded) }
    }
  })
  return i18n
}

function createCompleter(nuxt: NuxtApp, options: ResolvedI18nOptions): MessageResolver {
  const { locale, messages } = nuxt.payload.nuxtI18n!
  const recorded: Record<string, Lookups> = { [locale]: {}, ...JSON.parse(messages) }
  const lookups = new Map<unknown, Lookups>()
  for (const code in recorded) { lookups.set(options.messages[code] ??= {}, recorded[code]!) }
  let requested = false

  return (message, key) => {
    const ctx = nuxt._nuxtI18n
    const value = resolveValue(message, key)
    const embedded = lookups.get(toRaw(message))
    if (value != null || !embedded || ctx.loaded.get(locale)) { return value }

    if (Object.hasOwn(embedded, key)) { return embedded[key]! }
    // a message is no group, flat keys can start with the key of one (`status` and `'status.open'`)
    const group = Object.keys(embedded).find(x => typeof embedded[x] !== 'string' && key.startsWith(x + '.'))
    if (group) { return resolveValue(embedded[group], key.slice(group.length + 1)) }

    // once, a navigation tries again when it fails
    if (!requested && ctx.getLocale() === locale) {
      requested = true
      void ctx.loadMessages(locale)
    }
    return value
  }
}
