import { addTemplate, addVitePlugin } from '@nuxt/kit'
import { isObject } from '@intlify/shared'
import { relative } from 'pathe'
import { parseResource, resolveRawResourcePaths } from '../resources'

import type { Nuxt } from '@nuxt/schema'
import type { ResolvedI18nContext } from '../context'

const TEMPLATE = 'i18n-message-keys.mjs'
const ARGUMENT_RE = /\bt[em]?\)?\(\s*["'`]([^"'`$]*[^"'`$.])["'`]/g

/** Message keys, with a trailing dot for the groups to match the start of a key (`status.${state}`) */
function getCatalog(ctx: ResolvedI18nContext) {
  const catalog = new Set<string>()
  const collect = (value: unknown, key: string) => {
    if (!isObject(value)) { return }
    for (const k of Object.keys(value)) {
      catalog.add(key + k + (isObject(value[k]) ? '.' : ''))
      collect(value[k], key + k + '.')
    }
  }
  const paths = ctx.localeFileMetas.filter(x => x.type === 'static').map(x => x.path)
  for (const path of resolveRawResourcePaths(paths)) { collect(parseResource(path), '') }
  return catalog
}

/** The keys in the strings of a module, those of messages in scripts are only found as arguments */
export function findMessageKeys(code: string, catalog: Set<string>) {
  const keys = Array.from(code.matchAll(ARGUMENT_RE), x => x[1]!)
  for (const text of code.split(/["'`]|\$\{/)) {
    if (catalog.has(text)) { keys.push(text.replace(/\.$/, '')) }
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

  addVitePlugin({
    name: 'nuxtjs:i18n-message-keys',
    enforce: 'post',
    async transform(_, id, options) {
      if (!options?.ssr || !id.includes(TEMPLATE)) { return }
      // set when the client and server are built in parallel
      await nuxt._clientBuild
      return { code: `export default ${JSON.stringify(reachable)}`, map: { mappings: '' } }
    },
    generateBundle() {
      if (this.environment.config.consumer === 'server') { return }
      const catalog = getCatalog(ctx)
      const own = new Map<string, Set<string>>()
      const indexes = new Map<string, number>()
      for (const component of this.getModuleIds()) {
        if (!component.endsWith('.vue')) { continue }
        const keys = new Set<string>()
        const seen = new Set([component])
        for (const id of seen) {
          const info = this.getModuleInfo(id)
          // the templates of nuxt import every page and layout
          if (!info || id.includes('virtual:nuxt:') || id.startsWith(nuxt.options.buildDir)) { continue }
          if (!own.has(id)) { own.set(id, findMessageKeys(info.code ?? '', catalog)) }
          for (const key of own.get(id)!) { keys.add(key) }
          for (const dep of [...info.importedIds, ...info.dynamicallyImportedIds]) { seen.add(dep) }
        }
        if (keys.size) {
          reachable.modules[relative(this.environment.config.root, component)] = Array.from(keys, (key) => {
            if (!indexes.has(key)) { indexes.set(key, indexes.size) }
            return indexes.get(key)!
          })
        }
      }
      reachable.keys = [...indexes.keys()]
    },
  })
}
