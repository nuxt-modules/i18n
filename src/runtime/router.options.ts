import { useNuxtApp, useRequestURL } from '#imports'
import { resolveDefaultLocale } from './shared/locales'
import { getDomainLocales } from './shared/domain'
import { useRuntimeI18n } from './shared/utils'
import { resolveDomainRoutes } from './routing/domain'

import type { RouterConfig } from 'nuxt/schema'

type ResolveRoutes = NonNullable<RouterConfig['routes']>

function useHostDefaultLocale() {
  const runtimeI18n = useRuntimeI18n(useNuxtApp())
  return resolveDefaultLocale(
    useRequestURL({ xForwardedHost: true }).host,
    runtimeI18n.defaultLocale,
    getDomainLocales(runtimeI18n.domainLocales),
  )
}

const resolveHostRoutes: ResolveRoutes = routes => resolveDomainRoutes(routes, useHostDefaultLocale(), __I18N_STRATEGY__)

/** Turns what a `routes` router option merged after ours returns into the route table of the current host */
export function withDomainRoutes(resolveRoutes: RouterConfig['routes']): ResolveRoutes {
  if (!resolveRoutes || resolveRoutes === resolveHostRoutes) { return resolveHostRoutes }
  return async (routes) => {
    // resolved before awaiting, the Nuxt context is gone once the app's `routes` yields
    const defaultLocale = useHostDefaultLocale()
    return resolveDomainRoutes((await resolveRoutes(routes)) ?? routes, defaultLocale, __I18N_STRATEGY__)
  }
}

export default { routes: resolveHostRoutes } satisfies RouterConfig
