import { useNuxtApp, useRequestURL } from '#imports'
import { resolveDefaultLocale } from './shared/locales'
import { getDomainLocales } from './shared/domain'
import { useRuntimeI18n } from './shared/utils'
import { resolveDomainRoutes } from './routing/domain'

import type { RouterConfig } from 'nuxt/schema'
import type { RouteRecordRaw } from 'vue-router'

type RouteTable = readonly RouteRecordRaw[]
type RouteResult = RouteTable | null | undefined
type RouterOptions = Omit<RouterConfig, 'routes'> & { routes?: (routes: RouteTable) => RouteResult | PromiseLike<RouteResult> }

function isThenable(table: unknown): table is PromiseLike<RouteResult> {
  return table != null && (typeof table === 'object' || typeof table === 'function') && 'then' in table && typeof table.then === 'function'
}

export function wrapDomainRoutes(...routerOptions: (RouterOptions | null | undefined)[]): NonNullable<RouterConfig['routes']> {
  const base = routerOptions.reverse().find(options => options != null && Object.hasOwn(options, 'routes'))
  return function (this: RouterConfig | undefined, routes) {
    // The request context is only available synchronously, before an app's routes callback yields.
    const runtimeI18n = useRuntimeI18n(useNuxtApp())
    const defaultLocale = resolveDefaultLocale(
      useRequestURL({ xForwardedHost: true }).host,
      runtimeI18n.defaultLocale,
      getDomainLocales(runtimeI18n.domainLocales),
    )
    const resolve = (table: RouteResult) => resolveDomainRoutes(table ?? routes, defaultLocale, __I18N_STRATEGY__)
    const table = typeof base?.routes === 'function' ? base.routes.call(this ?? base, routes) : undefined
    return isThenable(table) ? Promise.resolve(table).then(resolve) : resolve(table)
  }
}

export default {
  routes: wrapDomainRoutes(),
} satisfies RouterConfig
