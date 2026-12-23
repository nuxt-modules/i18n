import { addTemplate, addVitePlugin } from '@nuxt/kit'
import { isObject } from '@intlify/shared'
import { relative } from 'pathe'
import { parseResource, resolveRawResourcePaths } from '../resources'

import type { Nuxt } from '@nuxt/schema'
import type { ResolvedI18nContext } from '../context'

const TEMPLATE = 'i18n-message-keys.mjs'
const ARGUMENT_RE = /\bt[em]?\)?\(\s*["'`]([^"'`$]*[^"'`$.])["'`]/g

/** Message keys by the text to find these with, a group has a trailing dot to match the start of a key (`status.${state}`) */
export function createCatalog(resources: unknown[]) {
  const catalog = new Map<string, Set<string>>()
  const add = (text: string, key: string) => catalog.set(text, (catalog.get(text) ?? new Set()).add(key))
  const collect = (value: unknown, key: string) => {
    if (!isObject(value)) { return }
    for (const k of Object.keys(value)) {
      add(key + k + (isObject(value[k]) ? '.' : ''), key + k)
      // there is no group to embed for flat keys (`'status.open'`), only each of the keys with the same start
      for (let i = k.indexOf('.'); i > 0; i = k.indexOf('.', i + 1)) { add(key + k.slice(0, i + 1), key + k) }
      collect(value[k], key + k + '.')
    }
  }
  for (const resource of resources) { collect(resource, '') }
  return catalog
}

/** The keys in the strings of a module, those of messages in scripts are only found as arguments */
export function findMessageKeys(code: string, catalog: Map<string, Set<string>>) {
  const keys = Array.from(code.matchAll(ARGUMENT_RE), x => x[1]!)
  for (const text of code.split(/["'`]|\$\{/)) {
    keys.push(...catalog.get(text) ?? [])
  }
  return new Set(keys)
}

/**
 * Collects the message keys which each component can reach in the client build, for the server build to embed.
 * Only with Vite, messages are otherwise requested when looking up one which was not rendered.
 */
export function setupMessageKeys(ctx: ResolvedI18nContext, nuxt: Nuxt) {
  const reachable = { keys: [] as string[], modules: {} as Record<string, number[]> }
  addTemplate({ filename: TEMPLATE, getContents: () => `export default ${JSON.stringify(reachable)}` })
  if (!ctx.options.experimental.preload || nuxt.options.dev) { return }

  // vite 5 has no environments, it builds the client and server with a config each
  let config: { root: string, build: { ssr?: unknown } }
  addVitePlugin({
    name: 'nuxtjs:i18n-message-keys',
    enforce: 'post',
    configResolved(resolved) { config = resolved },
    async transform(_, id, options) {
      if (!options?.ssr || !id.includes(TEMPLATE)) { return }
      // set when the client and server are built in parallel
      await nuxt._clientBuild
      return { code: `export default ${JSON.stringify(reachable)}`, map: { mappings: '' } }
    },
    generateBundle() {
      const environment = this.environment as typeof this.environment | undefined
      if (environment ? environment.config.consumer === 'server' : config.build.ssr) { return }
      const { root } = environment?.config ?? config
      const paths = ctx.localeFileMetas.filter(x => x.type === 'static').map(x => x.path)
      const catalog = createCatalog([...resolveRawResourcePaths(paths)].map(path => parseResource(path)))
      const localePaths = new Set(ctx.localeFilePaths)
      const own = new Map<string, Set<string>>()
      const indexes = new Map<string, number>()
      for (const component of this.getModuleIds()) {
        if (!component.endsWith('.vue')) { continue }
        const keys = new Set<string>()
        const seen = new Set([component])
        for (const id of seen) {
          const info = this.getModuleInfo(id)
          // the templates of nuxt import every page and layout, a locale file has every key
          if (!info || localePaths.has(id.split('?')[0]!) || id.includes('virtual:nuxt:') || id.startsWith(nuxt.options.buildDir)) { continue }
          if (!own.has(id)) { own.set(id, findMessageKeys(info.code ?? '', catalog)) }
          for (const key of own.get(id)!) { keys.add(key) }
          for (const dep of [...info.importedIds, ...info.dynamicallyImportedIds]) { seen.add(dep) }
        }
        if (keys.size) {
          reachable.modules[relative(root, component)] = Array.from(keys, (key) => {
            if (!indexes.has(key)) { indexes.set(key, indexes.size) }
            return indexes.get(key)!
          })
        }
      }
      reachable.keys = [...indexes.keys()]
    },
  })
}
