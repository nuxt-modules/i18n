import { resolveValue } from '@intlify/core-base'
import { deepCopy, getOwn } from '@intlify/shared'
import { toRaw } from 'vue'
import { createI18n } from 'vue-i18n'
import messageKeys from '#build/i18n-message-keys.mjs'
import { getComposer } from './compatibility'
import { isPrerenderable } from './context'
import { hasMessageFunction } from './shared/messages'

import type { NuxtApp } from '#app'
import type { Composer } from 'vue-i18n'
import type { ResolvedI18nOptions } from './shared/vue-i18n'

/** The messages by locale and the key used to look these up - `null` when the locale has no message for it */
type Messages = Record<string, Record<string, unknown>>
/** Receives the messages of a locale with the key looked up in these, returns the resolved value */
type Lookup = (messages: Record<string, unknown>, key: string, value: unknown) => unknown

declare module '#app' {
  interface NuxtPayload {
    /** The messages looked up while rendering as JSON, nuxt checks every value of an object when serializing it */
    nuxtI18n?: { locale: string, messages: string }
  }
}

/**
 * Creates an instance which embeds the messages looked up during SSR in the payload, the browser starts with
 * these and loads the complete messages when looking up another
 */
export function createPreloadedI18n(nuxt: NuxtApp, options: ResolvedI18nOptions) {
  if (import.meta.client && !nuxt.payload.nuxtI18n) { return createI18n(options) }

  const resolve = options.messageResolver ?? resolveValue
  const i18n = createI18n({
    ...options,
    messageResolver: (message, key) => lookup(message as Record<string, unknown>, key, resolve(message, key)) as ReturnType<typeof resolve>,
  })
  const composer = getComposer(i18n)
  // vue-i18n leaves the flat keys of its initial messages alone when given a resolver
  if (options.flatJson && !options.messageResolver) {
    for (const locale of composer.availableLocales) { composer.setLocaleMessage(locale, composer.getLocaleMessage(locale)) }
  }
  const lookup = import.meta.server ? createRecorder(nuxt, composer) : createCompleter(nuxt, composer)
  return i18n
}

function createRecorder(nuxt: NuxtApp, composer: Composer): Lookup {
  const { messages, getLocaleMessage, te } = composer
  const recorded: Messages = {}
  // resolvers do not receive the locale, the messages can also be those of another instance
  const locales = new Map<object, string | undefined>()
  let complete = true

  // messages which are read without a key cannot be recorded, the context itself also reads these when created
  const onRead = () => { complete &&= !nuxt._nuxtI18n }
  Object.defineProperties(composer, {
    messages: { get: () => (onRead(), messages) },
    getLocaleMessage: { get: () => (onRead(), getLocaleMessage) },
  })

  nuxt.hook('app:rendered', ({ ssrContext }) => {
    const ctx = nuxt._nuxtI18n
    const locale = ctx.getLocale()
    // what the rendered components can show later, looking up a key records it
    const reachable = new Set(Array.from(ssrContext?.modules ?? [], id => messageKeys.modules[id] ?? []).flat())
    for (const i of reachable) { te(messageKeys.keys[i]!) }
    const isEmbeddable = (x: string) => !ctx.usesRuntimeLoaders(x) && (!import.meta.prerender || isPrerenderable(x))
    if (complete && ctx.loaded.has(locale) && Object.keys(recorded).every(isEmbeddable) && !hasMessageFunction(recorded)) {
      nuxt.payload.nuxtI18n = { locale, messages: JSON.stringify(recorded) }
    }
  })

  return (message, key, value) => {
    const raw = toRaw(message)
    if (!locales.has(raw)) {
      const all = toRaw(messages.value) as Messages
      locales.set(raw, Object.keys(all).find(x => toRaw(all[x]) === raw))
    }
    const locale = locales.get(raw)
    if (locale) { (recorded[locale] ??= {})[key] = value ?? getOwn(message, key) ?? null }
    return value
  }
}

function createCompleter(nuxt: NuxtApp, composer: Composer): Lookup {
  const { locale, messages: recorded } = nuxt.payload.nuxtI18n!
  const embedded: Messages = { [locale]: {}, ...JSON.parse(recorded) }
  const messages = toRaw(composer.messages.value) as Messages
  let requested = false

  for (const code in embedded) {
    const target = messages[code] ??= {}
    for (const [key, value] of Object.entries(embedded[code]!)) {
      // the vue-i18n config can have another message for the key than the locale file which replaces it
      if (resolveValue(target, key) != null) { deepCopy(key.split('.').reduceRight((x, k) => ({ [k]: x }), value), target) }
    }
  }

  return (message, key, value) => {
    const ctx = nuxt._nuxtI18n
    if (value != null || ctx.loaded.has(locale)) { return value }

    const code = Object.keys(embedded).find(x => messages[x] === toRaw(message))
    if (!code) { return value }

    if (Object.hasOwn(embedded[code]!, key)) { return embedded[code]![key] }
    // embedded as part of a group
    for (let dot = key.lastIndexOf('.'); dot > 0; dot = key.lastIndexOf('.', dot - 1)) {
      const group = key.slice(0, dot)
      if (Object.hasOwn(embedded[code]!, group)) { return resolveValue(embedded[code]![group], key.slice(dot + 1)) }
    }

    // once, a navigation tries again when it fails
    if (!requested && ctx.getLocale() === locale) {
      requested = true
      void ctx.loadMessages(locale)
    }
    return value
  }
}
