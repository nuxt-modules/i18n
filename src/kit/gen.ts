import { joinURL } from 'ufo'
import { toArray } from '../utils'

const join = (...args: (string | undefined)[]) => args.filter(Boolean).join('')

/**
 * Options used during route localization in {@link localizeRoutes}
 */
export interface ComputedRouteOptions {
  locales: readonly string[]
  paths: Record<string, string>
}

/**
 * Generic route object
 */
export type LocalizableRoute = {
  name?: string
  path: string
  children?: LocalizableRoute[]
  alias?: string | string[]
  redirect?: string | LocalizableRoute
  file?: string
  [key: string]: unknown
}

/**
 * Resolver for route localization options
 */
export type RouteOptionsResolver = (route: LocalizableRoute, localeCodes: string[]) => ComputedRouteOptions | undefined

export type LocalizeRouteParams = {
  shouldPrefix: (path: string, locale: string, options: LocalizeRouteParams) => boolean
  /** locales to use for localization */
  locales: string[]
  /** indicates whether this is a default route for 'prefix_and_default' strategy */
  defaultTree: boolean
  /** parent route */
  parent?: LocalizableRoute
  /** localized parent route */
  parentLocalized?: LocalizableRoute
  /** accumulated full path of the parent route */
  parentPath?: string
  /** accumulated full path of the localized parent route */
  parentLocalizedPath?: string
}

/**
 * Compose a child path with its parent's full path, absolute child paths are kept as-is
 * (matching how Vue Router resolves nested paths).
 */
export function joinPath(parent: string | undefined, path: string): string {
  const full = (!parent || path.startsWith('/'))
    ? path
    : (parent === '/' ? '' : parent) + (path ? '/' + path : '')
  return full.replace(/\/+$/, '') || '/'
}

/**
 * A custom path is absolute, a child keeps the part after its parent's full localized path. Only
 * the full path tells whether it is nested there, a segment with the same name is not enough (#4179)
 */
function handlePathNesting(localizedPath: string, parentPath: string = '') {
  if (!parentPath || parentPath === '/' || localizedPath[0] !== '/') { return localizedPath }
  if (localizedPath === parentPath) { return '' }
  return localizedPath.startsWith(parentPath + '/') ? localizedPath.slice(parentPath.length + 1) : localizedPath
}

function formatTrailingSlash(path: string, trailingSlash: boolean, hasParent: boolean) {
  if (!path) { return '' }
  const isChildWithRelativePath = hasParent && !path.startsWith('/')
  return path.replace(/\/+$/, '') + (trailingSlash ? '/' : '') || (isChildWithRelativePath ? '' : '/')
}

/** A path of only optional params, which matches the path of its parent as well */
const OPTIONAL_PATH_RE = /^(?::\w+(?:\([^()/]*\))?\?(?:\/|$))+$/

/**
 * Applies `trailingSlash` to the paths and aliases of a route tree. Runs over the finished routes,
 * the paths the routing composables resolve come from routes left unlocalized as well (#3892)
 */
export function formatRoutes(routes: LocalizableRoute[], trailingSlash: boolean, parentPaths: string[] = []): LocalizableRoute[] {
  const hasParent = parentPaths.length > 0
  const hasIndex = routes.some(route => !route.path)
  return routes.map((route) => {
    const path = formatTrailingSlash(route.path, trailingSlash, hasParent)
    // a redirect which adds or removes the slash itself would end up redirecting to its own path
    const formatted: LocalizableRoute = { ...route, path: path === route.redirect ? route.path : path }
    formatted.alias &&= toArray(formatted.alias).map(alias => formatTrailingSlash(alias, trailingSlash, hasParent))
    // vue-router ranks a parent with a slash above an optional child, matching the exact path of the parent puts it first
    if (trailingSlash && hasParent && !hasIndex && OPTIONAL_PATH_RE.test(route.path)) {
      formatted.alias = [...toArray(formatted.alias ?? []), ...parentPaths]
    }
    if (formatted.children) {
      const paths = [formatted.path, ...toArray(formatted.alias ?? [])]
      formatted.children = formatRoutes(formatted.children, trailingSlash, paths.map(x => x[0] === '/' ? x : joinURL(parentPaths[0]!, x)))
    }
    return formatted
  })
}

function createLocalizeAliases(): RouteContext['localizeAliases'] {
  return (route: LocalizableRoute, locale: string, options: LocalizeRouteParams) => {
    const aliases = toArray(route.alias).filter(Boolean) as string[]
    return aliases.map(alias => options.shouldPrefix(alias, locale, options) ? join('/', locale, alias) : alias)
  }
}

function createLocalizeChildren(ctx: RouteContext): RouteContext['localizeChildren'] {
  return (route: LocalizableRoute, parentLocalized: LocalizableRoute, locale: string, opts: LocalizeRouteParams) => {
    const localizeParams = {
      ...opts,
      parent: route,
      locales: [locale],
      parentLocalized,
      parentPath: joinPath(opts.parentPath, route.path),
      parentLocalizedPath: joinPath(opts.parentLocalizedPath, parentLocalized.path),
    }
    return route.children?.flatMap(child => localizeSingleRoute(child, localizeParams, ctx)) ?? []
  }
}

export function getLocalizedRoute(
  route: LocalizableRoute,
  locale: string,
  localizedPath: string,
  options: LocalizeRouteParams,
  ctx: RouteContext,
) {
  const localized: LocalizableRoute = { ...route }
  localized.path = handlePathNesting(localizedPath, options.parentLocalizedPath)
  localized.name &&= ctx.localizeRouteName(localized, locale, options.defaultTree)
  localized.alias &&= ctx.localizeAliases(localized, locale, options)
  localized.children &&= ctx.localizeChildren(route, localized, locale, options)
  return localized
}

export function localizeSingleRoute(
  route: LocalizableRoute,
  options: LocalizeRouteParams,
  ctx: RouteContext,
): LocalizableRoute[] {
  // resolve custom route (config/page) options
  const resolved = ctx.optionsResolver(route, options.locales)
  // only the locales in scope apply, which for a child is the locale of its parent
  const routeOptions = resolved && { ...resolved, locales: resolved.locales.filter(l => options.locales.includes(l)) }
  ctx.onLocalize?.(route, routeOptions, options)
  if (!routeOptions) {
    return [route]
  }

  // Compact eligible top-level routes into a single regex-prefixed route.
  // Guards: only at the top level (no parent), not inside a default-tree pass.
  if (ctx.compactRoute && !options.defaultTree && options.parent == null
    && canCompactRoute(routeOptions, options.locales)
    && canCompactChildren(route.children, options.locales, ctx)) {
    const compacted = ctx.compactRoute(route, routeOptions, options)
    if (compacted) {
      // compaction keeps children as-is instead of walking them, report them here
      reportSkippedChildren(route, options, ctx)
      return compacted
    }
  }

  const resultRoutes: LocalizableRoute[] = []
  for (const locale of routeOptions.locales) {
    // use custom path if found
    const unprefixed = routeOptions.paths?.[locale] ?? route.path

    const prefixed = join('/', locale, unprefixed)
    const usePrefix = options.shouldPrefix(unprefixed, locale, options)

    const data = { route, prefixed, unprefixed, locale, usePrefix, ctx, options }
    for (const localizer of ctx.localizers) {
      if (!localizer.enabled(data)) { continue }
      resultRoutes.push(...localizer.localizer(data))
    }
  }

  return resultRoutes
}

/**
 * Fire `onLocalize` for descendants of a compacted route — these are compact-eligible
 * (all locales, no custom paths) so their localized paths are identical to their plain paths.
 */
function reportSkippedChildren(route: LocalizableRoute, options: LocalizeRouteParams, ctx: RouteContext): void {
  if (ctx.onLocalize == null || !route.children?.length) { return }
  const opts = { ...options, parentPath: joinPath(options.parentPath, route.path) }
  for (const child of route.children) {
    ctx.onLocalize(child, ctx.optionsResolver(child, options.locales), opts)
    reportSkippedChildren(child, opts, ctx)
  }
}

type LocalizerData = {
  route: LocalizableRoute
  prefixed: string
  unprefixed: string
  locale: string
  usePrefix: boolean
  ctx: RouteContext
  options: LocalizeRouteParams
}

export type RouteContext = {
  optionsResolver: RouteOptionsResolver
  isDefaultLocale: (locale: string) => boolean
  localizeAliases: (route: LocalizableRoute, locale: string, options: LocalizeRouteParams) => string[]
  localizeChildren: (
    route: LocalizableRoute,
    parentLocalized: LocalizableRoute,
    locale: string,
    opts: LocalizeRouteParams,
  ) => LocalizableRoute[]
  localizeRouteName: (name: LocalizableRoute, locale: string, isDefault: boolean) => string | undefined
  localizers: { enabled: (data: LocalizerData) => boolean, localizer: LocalizerFn }[]
  /** Called for each route visited during localization, before locale variants are produced. */
  onLocalize?: (
    route: LocalizableRoute,
    routeOptions: ComputedRouteOptions | undefined,
    options: LocalizeRouteParams,
  ) => void
  /** When set, eligible routes are compacted into a single regex-prefixed route instead of per-locale duplicates. */
  compactRoute?: (
    route: LocalizableRoute,
    routeOptions: ComputedRouteOptions,
    params: LocalizeRouteParams,
  ) => LocalizableRoute[] | undefined
}

type LocalizerFn = (data: LocalizerData) => LocalizableRoute[]

function createDefaultOptionsResolver(opts: { optionsResolver?: RouteOptionsResolver }): RouteOptionsResolver {
  return (route, locales) => {
    // unable to resolve options
    if (route.redirect && !route.file) { return undefined }
    // continue with default options if unset
    if (opts?.optionsResolver == null) { return { locales, paths: {} } }
    return opts.optionsResolver(route, locales)
  }
}

function createLocalizeRouteName(opts: {
  routesNameSeparator?: string
  defaultLocaleRouteNameSuffix?: string
}): RouteContext['localizeRouteName'] {
  const separator = opts.routesNameSeparator || '___'
  const defaultSuffix = opts.defaultLocaleRouteNameSuffix || 'default'
  return (route, locale, isDefault) => {
    if (route.name == null) { return }
    return !isDefault
      ? route.name + separator + locale
      : route.name + separator + locale + separator + defaultSuffix
  }
}

/**
 * Create a route context for localizing routes, includes default localizer
 */
export function createRouteContext(opts: {
  defaultLocales: string[]
  optionsResolver?: RouteOptionsResolver
  routesNameSeparator?: string
  defaultLocaleRouteNameSuffix?: string
  onLocalize?: RouteContext['onLocalize']
}) {
  const ctx = { localizers: [] as RouteContext['localizers'] } as RouteContext
  ctx.onLocalize = opts.onLocalize
  ctx.isDefaultLocale = (locale: string) => opts.defaultLocales.includes(locale)
  ctx.localizeRouteName = createLocalizeRouteName(opts)
  ctx.optionsResolver = createDefaultOptionsResolver(opts)
  ctx.localizeAliases = createLocalizeAliases()
  ctx.localizeChildren = createLocalizeChildren(ctx)

  /**
   * Default localizer
   */
  ctx.localizers.push({
    enabled: () => true,
    localizer: ({ prefixed, unprefixed, route, usePrefix, ctx, locale, options }) => [
      getLocalizedRoute(route, locale, usePrefix ? prefixed : unprefixed, options, ctx),
    ],
  })

  return ctx
}

/**
 * Check whether a route can be compacted into a single regex route.
 * A route is eligible when all provided locales are enabled and no per-locale custom paths are defined.
 */
export function canCompactRoute(
  routeOptions: ComputedRouteOptions | undefined,
  allLocales: readonly string[],
): boolean {
  if (!routeOptions) { return false }
  if (routeOptions.locales.length !== allLocales.length) { return false }
  return Object.keys(routeOptions.paths).length === 0
}

/**
 * Recursively check that all child routes are also eligible for compaction.
 * A parent with compact-eligible options but a child with per-locale custom paths
 * cannot be compacted since children of the compact route would miss the custom paths.
 */
function canCompactChildren(
  children: LocalizableRoute[] | undefined,
  allLocales: readonly string[],
  ctx: RouteContext,
): boolean {
  if (!children?.length) { return true }
  for (const child of children) {
    const childOptions = ctx.optionsResolver(child, allLocales as string[])
    if (!canCompactRoute(childOptions, allLocales)) { return false }
    if (!canCompactChildren(child.children, allLocales, ctx)) { return false }
  }
  return true
}
