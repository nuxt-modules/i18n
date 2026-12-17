import type { LocaleMessages } from '@intlify/core'
import type { DefineLocaleMessage } from '@intlify/h3'
import { type ServerEvent, getRequestURL, useRuntimeConfig } from '#i18n-server-runtime'
import { type ResolvedI18nOptions, setupVueI18nOptions } from '../shared/vue-i18n'
import { createLocaleConfigs, resolveDefaultLocale } from '../shared/locales'
import { getDomainLocales } from '../shared/domain'
import { getMergedMessages } from './utils/messages'

import type { I18nPublicRuntimeConfig } from '#internal-i18n-types'
import type { ServerRedirect } from './runtime/types'

export function tryUseI18nContext(event: ServerEvent) {
  return (event.context as I18nEventContext).nuxtI18n
}

export async function initializeI18nContext(event: ServerEvent) {
  const runtimeI18n = useRuntimeConfig(event).public.i18n as unknown as I18nPublicRuntimeConfig
  const defaultLocale: string = runtimeI18n.defaultLocale || ''
  const options = await setupVueI18nOptions(
    resolveDefaultLocale(getRequestURL(event).host, defaultLocale, getDomainLocales(runtimeI18n.domainLocales)),
  )
  const localeConfigs = createLocaleConfigs(options.fallbackLocale)
  const ctx = createI18nContext()

  ctx.vueI18nOptions = options
  ctx.localeConfigs = localeConfigs

  ;(event.context as I18nEventContext).nuxtI18n = ctx
  return ctx
}

export function createI18nContext(): I18nServerContext {
  return {
    messages: {},
    slp: {},
    localeConfigs: {},
    trackMap: {},
    registeredKeys: new Set(),
    renderedModules: [],
    vueI18nOptions: undefined,
    trackKey(key, locale) {
      this.trackMap[locale] ??= new Set<string>()
      this.trackMap[locale].add(key)
    },
    async loadMessages(locale: string) {
      return (await getMergedMessages(locale, this.localeConfigs?.[locale]?.fallbacks ?? [])) ?? {}
    },
  }
}

interface ServerLocaleConfig {
  /**
   * Message files (and its fallback locale message files) are cacheable
   */
  cacheable: boolean
  /**
   * Fallback locale codes
   */
  fallbacks: string[]
}

/** @internal */
export interface I18nServerContext {
  /**
   * Cached locale configurations based on runtime config
   * @internal
   */
  localeConfigs?: Record<string, ServerLocaleConfig>
  /**
   * SwitchLocalePath dynamic parameters state
   * @internal
   */
  slp: Record<string, unknown>
  /**
   * The messages inserted into the rendered HTML for hydration, set by the preload plugin
   * @internal
   */
  messages: LocaleMessages<DefineLocaleMessage>
  /**
   * The locale which can hydrate from `messages` followed by its fallbacks, unset when these may lack messages used by the page, the client then requests messages while hydrating
   * @internal
   */
  preloadedLocales?: string[]
  /**
   * The list of keys that are tracked for the current request
   * @internal
   */
  trackMap: Record<string, Set<string>>
  /**
   * Keys to include which may not be looked up while rendering
   * @internal
   */
  registeredKeys: Set<string>
  /**
   * Components rendered for the current request
   * @internal
   */
  renderedModules: string[]
  /**
   * Track message key for the current request
   * @internal
   */
  trackKey: (key: string, locale: string) => void
  /**
   * Load merged messages for a locale, skipping the messages endpoint round-trip
   * @internal
   */
  loadMessages: (locale: string) => Promise<LocaleMessages<DefineLocaleMessage>>
  detectLocale?: string
  /**
   * Redirect resolved for the current page request
   * @internal
   */
  redirect?: ServerRedirect
  vueI18nOptions?: ResolvedI18nOptions
}

interface I18nEventContext {
  nuxtI18n?: I18nServerContext
}

declare module 'h3' {
  interface H3EventContext extends I18nEventContext {}
}
