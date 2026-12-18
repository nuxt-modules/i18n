import { definePlugin as _definePlugin } from 'nitro'
import { defineCachedHandler as _defineCachedHandler } from 'nitro/cache'
import { useStorage as _useStorage } from 'nitro/storage'
import {
  createError as _createError,
  getRequestURL as _getRequestURL,
  getRouterParam as _getRouterParam,
  setCookie as _setCookie,
  useRuntimeConfig as _useRuntimeConfig,
  useServerHooks,
} from 'nuxt/server'
import { defineI18nMiddleware as _defineI18nMiddleware } from '../intlify'

import type { RequestEvent } from 'nuxt/schema'
import type { CookieSerializeOptions } from 'cookie-es'
import type { CoreOptions } from '@intlify/core'
import type { CacheOptions, I18nServerHooks } from './types'

export type ServerEvent = RequestEvent

export function definePlugin(setup: (hooks: I18nServerHooks<ServerEvent>) => void | Promise<void>) {
  return _definePlugin((nitro) => {
    const serverHooks = useServerHooks()
    return setup({
      onRequest: fn => nitro.hooks.hook('request', event => fn(event as unknown as ServerEvent)),
      onAfterResponse: fn => nitro.hooks.hook('response', (_response, event) => fn(event as unknown as ServerEvent)),
      onBeforeRender: fn => serverHooks.hook('render:route', async (_context, extra) => {
        const event = extra.event as unknown as ServerEvent
        const redirect = await fn(event)
        if (redirect) {
          event.res.status = redirect.status
          event.res.headers.set('location', redirect.location)
        }
      }),
      onRenderHTML: fn => serverHooks.hook('render:html', (html, { event }) => fn(html, event as unknown as ServerEvent)),
    })
  })
}

export const useRuntimeConfig = (_event?: ServerEvent) => _useRuntimeConfig()

export const useStorage = (base: string): ReturnType<typeof _useStorage> => _useStorage(base)

export const I18N_HANDLER_CACHE_PREFIX = 'nitrohandlers:i18n'

export const defineEventHandler = <T>(handler: (event: ServerEvent) => T) => handler

export const defineCachedHandler = <T>(handler: (event: ServerEvent) => T | Promise<T>, options: CacheOptions<ServerEvent>) => {
  const cached = _defineCachedHandler(handler as unknown as Parameters<typeof _defineCachedHandler>[0], options as Parameters<typeof _defineCachedHandler>[1])

  return (_event: ServerEvent) => {
    const event = _event as unknown as Parameters<typeof cached>[0]
    const response = cached(event)
    // ocache <=0.3.2 shares the pending call of a cache miss between requests, on Cloudflare Workers
    // it never settles once the request that made it has ended (#4261, unjs/ocache#118) - registered
    // here that request outlives its client. Costs a few percent per request on every platform.
    // TODO: remove when every supported nitro resolves an ocache with unjs/ocache#119
    event.waitUntil(Promise.resolve(response).catch(() => {}))
    return response
  }
}

export const getRouterParam = (event: ServerEvent, name: string) => _getRouterParam(event, name)

export const createError = (input: { status: number, message: string }) => _createError(input)

export const getRequestURL = (event: ServerEvent) => _getRequestURL(event, { xForwardedHost: true })

/**
 * The path and query of a page render, without `app.baseURL`
 */
export const getRenderPath = (event: ServerEvent) => event.url.pathname + event.url.search

export const setCookie = (event: ServerEvent, name: string, value: string, options: CookieSerializeOptions) =>
  _setCookie(event, name, value, options)

export const setResponseHeader = (event: ServerEvent, name: string, value: string) => event.res.headers.set(name, value)

export const defineI18nMiddleware = (options: CoreOptions) => _defineI18nMiddleware(options)
