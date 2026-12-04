import { deepCopy } from '@intlify/shared'
import { localeDetector } from '#internal/i18n-locale-detector.mjs'
import { getMergedMessages } from './messages'
import { createLocaleConfigs } from '../../shared/locales'

import type { ServerEvent } from '#i18n-server-runtime'
import type { CoreOptions, FallbackLocale, Locale } from '@intlify/core'

/**
 * Sources already copied into each target - cached messages are frozen and, with the default memory
 * storage, the same object on every request, so copying them again would only rewrite identical data
 */
const copiedSources = new WeakMap<object, WeakSet<object>>()

export function createUserLocaleDetector(defaultLocale: string, fallbackLocale: FallbackLocale) {
  // resolved once, like the core context that translates with this `fallbackLocale`
  const localeConfigs = createLocaleConfigs(fallbackLocale)

  return async (event: ServerEvent, i18nCtx: CoreOptions): Promise<Locale> => {
    const locale = localeDetector!(event, { defaultLocale, fallbackLocale })

    // Merge messages into i18n context which contains unserializable messages from vue-i18n
    // configurations - read in-process, `$fetch` would serialize message functions away (#3880)
    const messages = (await getMergedMessages(locale, localeConfigs[locale]?.fallbacks ?? [])) ?? {}
    for (const locale of Object.keys(messages)) {
      const source = messages[locale]!
      const target = i18nCtx.messages![locale] ??= {}
      const copied = copiedSources.get(target) ?? new WeakSet()
      if (copied.has(source)) { continue }
      deepCopy(source, target)
      copiedSources.set(target, copied.add(source))
    }

    return locale
  }
}
