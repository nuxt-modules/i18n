import {
  type ServerEvent,
  createError,
  defineCachedFunction,
  defineCachedHandler,
  defineEventHandler,
  getRouterParam,
  setResponseHeader,
} from '#i18n-server-runtime'
import { tryUseI18nContext } from '../context'
import { getMergedMessages } from '../utils/messages'
import { warnMissedMessageFunctions } from '../../shared/messages'
import { setupVueI18nOptions } from '../../shared/vue-i18n'
import { createLocaleConfigs } from '../../shared/locales'

// bound once, the define inlines an object literal
const localeHashes: Record<string, string> = __I18N_LOCALE_HASHES__

// keyed by `event.context`, which nitro shares with the events of the inner cached function
const requestLocaleConfigs = new WeakMap<object, Promise<ReturnType<typeof createLocaleConfigs>>>()

/**
 * Locale configs only depend on the vue-i18n `fallbackLocale`, so this route does not need
 * `initializeI18nContext`, which reads the per-event runtime config (a deep copy on nitropack 2)
 */
function getLocaleConfigs(event: ServerEvent) {
  const ctx = tryUseI18nContext(event)
  if (ctx?.localeConfigs) { return Promise.resolve(ctx.localeConfigs) }

  let localeConfigs = requestLocaleConfigs.get(event.context)
  if (!localeConfigs) {
    localeConfigs = setupVueI18nOptions('').then(options => createLocaleConfigs(options.fallbackLocale))
    requestLocaleConfigs.set(event.context, localeConfigs)
  }
  return localeConfigs
}

/**
 * Load messages for the specified locale event parameter
 */
const _messagesHandler = defineEventHandler(async (event: ServerEvent) => {
  const locale = getRouterParam(event, 'locale')

  if (!locale) {
    throw createError({ status: 400, message: 'Locale not specified.' })
  }

  const localeConfigs = await getLocaleConfigs(event)
  // `in` would also accept `constructor` and other prototype keys
  if (!Object.hasOwn(localeConfigs, locale)) {
    throw createError({ status: 404, message: `Locale '${locale}' not found.` })
  }

  const messages = (await getMergedMessages(locale, localeConfigs[locale]!.fallbacks)) ?? {}
  // this response is where message functions get dropped - prerender is when SSG bakes it
  if (import.meta.dev || import.meta.prerender) {
    for (const k of Object.keys(messages)) {
      warnMissedMessageFunctions(k, messages[k])
    }
  }
  return messages
})

const getCacheKey = (event: ServerEvent) =>
  [getRouterParam(event, 'locale') ?? 'null', getRouterParam(event, 'hash') ?? 'null'].join('-')

async function shouldBypassCache(event: ServerEvent) {
  // without the message cache nitro would still write an entry that expires at once, which redis rejects (#4112)
  if (!__I18N_CACHE__) { return true }
  const locale = getRouterParam(event, 'locale')
  if (locale == null) { return false }
  const localeConfigs = await getLocaleConfigs(event)
  return !localeConfigs[locale]?.cacheable
}

const _cachedMessageLoader = defineCachedFunction(_messagesHandler, {
  name: 'i18n:messages-internal',
  maxAge: !__I18N_CACHE__ ? -1 : 60 * 60 * 24,
  getKey: getCacheKey,
  shouldBypassCache,
})

/**
 * Load messages for the specified locale event parameter (cached)
 */
const _messagesHandlerCached = defineCachedHandler(_cachedMessageLoader, {
  name: 'i18n:messages',
  maxAge: !__I18N_CACHE__ ? -1 : __I18N_HTTP_CACHE_DURATION__,
  swr: false,
  getKey: getCacheKey,
  shouldBypassCache,
})

const messagesHandler = import.meta.dev ? _messagesHandler : _messagesHandlerCached

/**
 * Load messages for the specified locale event parameter
 * - uses `messagesHandler` in development
 * - uses `cachedMessagesHandler` in production
 */
export default defineEventHandler((event: ServerEvent) => {
  const locale = getRouterParam(event, 'locale')
  if (locale != null && getRouterParam(event, 'hash') === localeHashes[locale]) {
    return messagesHandler(event)
  }

  // any other hash is still served, for a client of a previous build, but kept out of every cache -
  // each one would otherwise get an entry of its own
  setResponseHeader(event, 'cache-control', 'no-store')
  return _messagesHandler(event)
})
