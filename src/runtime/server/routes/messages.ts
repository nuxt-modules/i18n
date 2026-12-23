import {
  type ServerEvent,
  createError,
  defineCachedHandler,
  defineEventHandler,
  getRouterParam,
  setResponseHeader,
} from '#i18n-server-runtime'
import { vueI18nConfigs } from '#internal/i18n-options.mjs'
import { getMergedMessages } from '../utils/messages'
import { loadVueI18nOptions, warnMissedMessageFunctions } from '../../shared/messages'
import { createLocaleConfigs } from '../../shared/locales'

// bound once, the define inlines an object literal
const localeHashes: Record<string, string> = __I18N_LOCALE_HASHES__

const requestLocaleConfigs = new WeakMap<object, Promise<ReturnType<typeof createLocaleConfigs>>>()

/**
 * Locale configs only depend on the vue-i18n options, the i18n context would also read the
 * per-event runtime config - a deep copy on nitropack 2 that this request has no other use for
 */
function resolveLocaleConfigs(event: ServerEvent) {
  // once per request, nitro shares `event.context` with the events of its cached handler
  let localeConfigs = requestLocaleConfigs.get(event.context)
  if (!localeConfigs) {
    localeConfigs = loadVueI18nOptions(vueI18nConfigs).then(options => createLocaleConfigs(options.fallbackLocale ?? false))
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

  const localeConfigs = await resolveLocaleConfigs(event)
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
  return !(await resolveLocaleConfigs(event))[locale]?.cacheable
}

/**
 * Load messages for the specified locale event parameter (cached)
 */
const _messagesHandlerCached = defineCachedHandler(_messagesHandler, {
  name: 'i18n:messages',
  maxAge: !__I18N_CACHE__ ? -1 : __I18N_HTTP_CACHE_DURATION__,
  swr: false,
  getKey: getCacheKey,
  shouldBypassCache,
})

const messagesHandler = import.meta.dev ? _messagesHandler : _messagesHandlerCached

// `navigator` can be turned off with a compatibility flag
const isWorkerd = () => 'WebSocketPair' in globalThis

/**
 * Load messages for the specified locale event parameter
 * - uses `messagesHandler` in development
 * - uses `cachedMessagesHandler` in production
 */
export default defineEventHandler(async (event: ServerEvent) => {
  const locale = getRouterParam(event, 'locale')
  if (locale != null && getRouterParam(event, 'hash') === localeHashes[locale]) {
    // nitro's cache hands the pending call of its handler to every request for the same key, and
    // on Cloudflare Workers that call never settles once the request that made it has ended
    // (#4261, nitrojs/nitro-v2#52) - loaded here first, it has nothing left to wait for in there.
    // Elsewhere the shared call is what keeps concurrent requests from each running the loaders.
    if (!import.meta.dev && isWorkerd() && !(await shouldBypassCache(event))) {
      await _messagesHandler(event)
    }
    return messagesHandler(event)
  }

  // any other hash is still served, for a client of a previous build, but kept out of every cache -
  // each one would otherwise get an entry of its own
  setResponseHeader(event, 'cache-control', 'no-store')
  return _messagesHandler(event)
})
