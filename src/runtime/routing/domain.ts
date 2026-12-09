import type { RouteRecordNormalized, RouteRecordRaw, Router } from 'vue-router'
import type { Strategies } from '#internal-i18n-types'
import { defaultRouteNameSuffix, getLocaleFromRouteName } from '#i18n-kit/routing'

const domainRouteTables = new WeakMap<readonly RouteRecordRaw[], Map<string, RouteRecordRaw[]>>()
const domainRouteTableLocales = new WeakMap<readonly RouteRecordRaw[], string>()

const isDefaultVariant = (name: unknown) => String(name).endsWith(defaultRouteNameSuffix)

/** A parent with an index child has no name, its first named descendant tells which tree it belongs to */
function routeName(route: RouteRecordRaw): string {
  if (route.name) { return String(route.name) }
  for (const child of route.children ?? []) {
    const name = routeName(child)
    if (name) { return name }
  }
  return ''
}

function hasDefaultVariant(routes: readonly RouteRecordRaw[], locale: string): boolean {
  return routes.some((route) => {
    const name = routeName(route)
    return isDefaultVariant(name) && getLocaleFromRouteName(name) === locale
  })
}

function createHostRules(routes: readonly RouteRecordRaw[], defaultLocale: string, strategy: Strategies) {
  const isHostLocale = (name: unknown) => getLocaleFromRouteName(String(name)) === defaultLocale
  // without a prefix locales can share a path, the host's own routes go first to be the ones matching it (#3226)
  if (strategy === 'no_prefix') {
    return { prunes: () => false, moves: (name: unknown) => !isHostLocale(name), moveRoute: (route: RouteRecordRaw) => route }
  }
  // `prefix_and_default` serves its default locale both unprefixed and prefixed, so the host's
  // own variant is kept. The build only emits variants for locales that are a domain default
  // somewhere, so when the host default has none the prefixed route is unprefixed instead
  const keepsDefaultVariant = strategy === 'prefix_and_default' && hasDefaultVariant(routes, defaultLocale)
  const escapedLocale = defaultLocale.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const prefix = new RegExp(`^/${escapedLocale}(?:/|$)`)
  const unprefix = (path: string) => path.replace(prefix, '/')

  function moveRoute(route: RouteRecordRaw): RouteRecordRaw {
    if (route.meta?.i18n === false) { return route }
    const record = { ...route, path: unprefix(route.path) } as RouteRecordRaw
    if (route.alias != null) {
      record.alias = Array.isArray(route.alias) ? route.alias.map(unprefix) : unprefix(route.alias)
    }
    if (route.children) { record.children = route.children.map(moveRoute) }
    return record
  }

  return {
    /** A `___default` variant this host does not serve */
    prunes: (name: unknown) => isDefaultVariant(name) && !(keepsDefaultVariant && isHostLocale(name)),
    /** A route added after the others - a prefixed route of the host's own locale, served unprefixed here */
    moves: (name: unknown) => !keepsDefaultVariant && !isDefaultVariant(name) && isHostLocale(name),
    moveRoute,
  }
}

function createDomainRoutes(routes: readonly RouteRecordRaw[], defaultLocale: string, strategy: Strategies): RouteRecordRaw[] {
  const rules = createHostRules(routes, defaultLocale, strategy)
  const kept: RouteRecordRaw[] = []
  const moved: RouteRecordRaw[] = []
  for (const route of routes) {
    const name = routeName(route)
    if (rules.prunes(name)) { continue }
    if (rules.moves(name)) { moved.push(rules.moveRoute(route)) } else { kept.push(route) }
  }
  return [...kept, ...moved]
}

/**
 * Returns the route table for a host whose unprefixed locale is `defaultLocale`, built from the
 * `___default` variants generated for every domain default. Used by both `differentDomains` and
 * `multiDomainLocales` under the `*_default` strategies, `no_prefix` only orders the routes.
 *
 * Tables are cached per source array and locale, so every host with the same unprefixed locale
 * receives the same array.
 */
export function resolveDomainRoutes(routes: readonly RouteRecordRaw[], defaultLocale: string, strategy: Strategies): readonly RouteRecordRaw[] {
  if (strategy === 'prefix') { return routes }

  let tables = domainRouteTables.get(routes)
  if (!tables) {
    tables = new Map()
    domainRouteTables.set(routes, tables)
  }

  const key = strategy + ':' + defaultLocale
  let table = tables.get(key)
  if (!table) {
    table = createDomainRoutes(routes, defaultLocale, strategy)
    tables.set(key, table)
    domainRouteTableLocales.set(table, defaultLocale)
  }
  return table
}

/**
 * Rebuilds the route table of an existing router for the current domain. Only applies when the
 * app replaces the `routes` router option; a router created from {@link resolveDomainRoutes} for
 * `defaultLocale` is left untouched.
 */
export function setupMultiDomainLocales(defaultLocale: string, strategy: Strategies, router: Router) {
  if (strategy === 'prefix') { return }
  // an app without pages runs Nuxt's built-in router, which has no route table
  const routes = router.options.routes as readonly RouteRecordRaw[] | undefined
  if (!routes || domainRouteTableLocales.get(routes) === defaultLocale) { return }

  const rules = createHostRules(routes, defaultLocale, strategy)
  // the live records carry what the app has changed, nested routes and aliases are records of their own
  const records = new Map<unknown, RouteRecordNormalized>()
  const aliases = new Map<RouteRecordNormalized, string[]>()
  for (const record of router.getRoutes()) {
    if (rules.prunes(record.name)) {
      router.removeRoute(record.name!)
    } else if (record.aliasOf) {
      aliases.set(record.aliasOf, [...aliases.get(record.aliasOf) ?? [], record.path])
    } else {
      records.set(record.name, record)
    }
  }
  // only top-level routes are added again, their children follow them
  for (const route of routes) {
    const name = routeName(route)
    if (!rules.moves(name)) { continue }
    if (!route.name) {
      // a parent without a name has no record to look up
      if (router.hasRoute(name)) { router.addRoute(rules.moveRoute(route)) }
      continue
    }
    // a route the app has removed has no record and stays removed
    const record = records.get(route.name)
    if (record) { router.addRoute(rules.moveRoute({ ...record, alias: aliases.get(record) ?? [] } as RouteRecordRaw)) }
  }
}
