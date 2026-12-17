/* eslint-disable @typescript-eslint/no-explicit-any */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { isObject } from '@intlify/shared'
import { parseAndWalk } from 'oxc-walker'
import { relative, resolve } from 'pathe'
import { readStaticResource, resolveRawResourcePaths } from '../resources'

import type { Nuxt } from '@nuxt/schema'
import type { Plugin } from 'vite'
import type { ResolvedI18nContext } from '../context'

/** The message keys the app and each of its components could look up, as indexes into `keys` */
interface MessageKeysManifest { keys: string[], shared: number[], modules: Record<string, number[]> }

interface ModuleKeys {
  /** every string, a key can be defined apart from where it is translated */
  strings: Set<string>
  /** strings passed to translation functions */
  args: Set<string>
  /** partially known strings - `status.${state}` */
  patterns: Set<string>
}

const TRANSLATION_FN_RE = /^\$?(?:t|te|tm|rt)$/
// modules of packages are only scanned when these translate
const TRANSLATES_RE = /i18n|\$t\b/
// templates of nuxt importing every page and layout, these are only included when rendered
const RENDERED_RE = /(?:\/|%2F)(?:routes|layouts|components\.plugin|component-chunk|components\.islands)\.(?:mjs|js|ts)(?:$|\?)/
const escapeRE = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const manifestPath = (nuxt: Nuxt) => resolve(nuxt.options.buildDir, 'i18n-message-keys.json')

// evaluated when nitro is bundled, after the client build has written the manifest
export const getMessageKeysTemplate = (nuxt: Nuxt) => () => {
  const path = manifestPath(nuxt)
  return `export default ${!nuxt.options.dev && existsSync(path) ? readFileSync(path, 'utf8') : '{ "keys": [], "shared": [], "modules": {} }'}`
}

function getString(node: any): string | undefined {
  if (node?.type === 'Literal' && typeof node.value === 'string') { return node.value }
  if (node?.type === 'TemplateLiteral' && !node.expressions.length) { return node.quasis[0].value.cooked }
}

function getPattern(node: any): string {
  const value = getString(node)
  if (value != null) { return escapeRE(value) }
  if (node.type === 'TemplateLiteral') {
    return node.quasis.map((x: any) => escapeRE(x.value.cooked ?? '')).join('.*')
  }
  if (node.type === 'BinaryExpression' && node.operator === '+') { return getPattern(node.left) + getPattern(node.right) }
  return '.*'
}

export function scanMessageKeys(code: string, id: string): ModuleKeys {
  const found: ModuleKeys = { strings: new Set(), args: new Set(), patterns: new Set() }
  parseAndWalk(code, id, (node: any) => {
    const value = getString(node)
    if (value != null) { found.strings.add(value) }
    if (node.type === 'TemplateLiteral' || node.type === 'BinaryExpression') {
      const pattern = getPattern(node)
      // matching anything would include every key
      if (pattern.includes('.*') && /\w{2}/.test(pattern)) { found.patterns.add(pattern) }
    }
    if (node.type === 'CallExpression') {
      // templates call functions of `<script setup>` as `_unref(t)('key')`
      const callee = node.callee.type === 'CallExpression' ? node.callee.arguments[0] : node.callee
      const name = callee?.name ?? callee?.property?.name
      const arg = getString(node.arguments[0])
      if (arg != null && name && TRANSLATION_FN_RE.test(name)) { found.args.add(arg) }
    }
  })
  return found
}

function getCatalog(ctx: ResolvedI18nContext) {
  const keys = new Set<string>()
  const parents = new Set<string>()
  const collect = (value: Record<string, unknown>, prefix = '') => {
    for (const k of Object.keys(value)) {
      const key = prefix + k
      keys.add(key)
      if (isObject(value[k])) {
        parents.add(key)
        collect(value[k] as Record<string, unknown>, key + '.')
      }
    }
  }
  const paths = ctx.localeFileMetas.filter(x => x.type === 'static').map(x => x.path)
  // messages in scripts are left out, the keys of these are only found when passed to a translation function
  for (const path of resolveRawResourcePaths(paths)) { collect(JSON.parse(readStaticResource(ctx, path))) }
  return { keys, parents }
}

/** Collects the message keys each component can reach from the modules of the client build */
export const MessageKeysPlugin = (ctx: ResolvedI18nContext, nuxt: Nuxt): Plugin => {
  const scanned = new Map<string, ModuleKeys>()
  const isRenderedTemplate = (id: string) =>
    RENDERED_RE.test(id) && (id.includes('virtual:nuxt:') || id.startsWith(nuxt.options.buildDir))
  let root = ''
  return {
    name: 'nuxtjs:i18n-message-keys',
    enforce: 'post',
    configResolved(config) { root = config.root },
    transform(code, id) {
      if (id.includes('type=style') || /\.css(?:$|\?)/.test(id)) { return }
      if (id.includes('node_modules') && !TRANSLATES_RE.test(code)) { return }
      try {
        scanned.set(id, scanMessageKeys(code, 'module.js'))
      } catch { /* not a script */ }
    },
    generateBundle() {
      const { keys: catalog, parents } = getCatalog(ctx)
      const all = [...catalog]
      const matched = new Map<string, string[]>()
      const own = new Map<string, Set<string>>()
      for (const [id, { strings, args, patterns }] of scanned) {
        const keys = new Set<string>(args)
        for (const s of strings) {
          if (catalog.has(s) && (!parents.has(s) || s.includes('.'))) { keys.add(s) }
        }
        for (const p of patterns) {
          if (!matched.has(p)) {
            const re = new RegExp(`^${p}$`)
            matched.set(p, all.filter(k => re.test(k)))
          }
          for (const k of matched.get(p)!) { keys.add(k) }
        }
        own.set(id, keys)
      }

      const reach = (entry: string) => {
        const seen = new Set([entry])
        const keys = new Set<string>()
        for (const id of seen) {
          for (const k of own.get(id) ?? []) { keys.add(k) }
          const info = this.getModuleInfo(id)
          if (!info || isRenderedTemplate(id)) { continue }
          for (const dep of info.importedIds) { seen.add(dep) }
          for (const dep of info.dynamicallyImportedIds) { seen.add(dep) }
        }
        return keys
      }

      const index = new Map<string, number>()
      const toIndexes = (keys: Iterable<string>) => Array.from(keys, (k) => {
        if (!index.has(k)) { index.set(k, index.size) }
        return index.get(k)!
      })
      const ids = [...this.getModuleIds()]
      // client components of server components are entries as well
      const shared = new Set(ids.filter(id => this.getModuleInfo(id)?.isEntry && !id.endsWith('.vue')).flatMap(id => [...reach(id)]))
      const manifest: MessageKeysManifest = { keys: [], shared: toIndexes(shared), modules: {} }
      for (const id of ids) {
        if (!id.endsWith('.vue')) { continue }
        const keys = [...reach(id)].filter(k => !shared.has(k))
        if (keys.length) { manifest.modules[relative(root, id)] = toIndexes(keys) }
      }
      manifest.keys = [...index.keys()]
      writeFileSync(manifestPath(nuxt), JSON.stringify(manifest))
    },
  }
}
