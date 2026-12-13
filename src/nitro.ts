import { parseNodeModulePath, resolveModuleExportNames } from 'mlly'
import { defu } from 'defu'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { parseSync } from 'oxc-parser'
import {
  addNitroPlugin,
  addServerHandler,
  addServerImports,
  addServerTemplate,
  isNuxtMajorVersion,
  resolveModule,
  resolvePath,
  resolveServerVariant,
} from '@nuxt/kit'
import { createUnplugin } from 'unplugin'
import yamlPlugin from '@rollup/plugin-yaml'
import json5Plugin from '@miyaneee/rollup-plugin-json5'
import { getDefineConfig } from './bundler'
import { readStaticResource } from './resources'
import { isAbsolute, join, normalize, relative } from 'pathe'
import { logger, toArray } from './utils'
import { EXECUTABLE_EXTENSIONS } from './constants'

import type { Nuxt } from '@nuxt/schema'
import type { RollupPlugin } from 'unplugin'
import type { FileMeta } from './types'
import type { ResolvedI18nContext } from './context'
import { generateTemplateNuxtI18nOptions } from './template'

const moduleURL = new URL(import.meta.url)

export async function setupNitro(ctx: ResolvedI18nContext, nuxt: Nuxt) {
  // `nuxt` is declared to prevent a warning, there is no i18n server runtime for it
  const serverApi = resolveServerVariant({ nitro2: 'nitro2', nitro3: 'nitro3', nuxt: undefined } as const)
  if (!serverApi) {
    // without the i18n server runtime, the app loads every locale and redirects by itself
    ctx.undeliverableLocales = [...ctx.localeCodes]
    ctx.options.experimental.nitroContextDetection = false
    return
  }
  // `experimental.nitroViteEnvironment` is deprecated, a nuxt 4 host keeps nitro's own build (nuxt/nuxt#37395)
  const viteEnvironment = serverApi === 'nitro3' && nuxt.options.builder === '@nuxt/vite-builder' && !isNuxtMajorVersion(4, nuxt)

  const serverRuntime = ctx.resolver.resolve(`./runtime/server/runtime/${serverApi}`)
  nuxt.options.alias['#i18n-server-runtime'] = serverRuntime

  addServerTemplate({
    filename: '#internal/i18n-options.mjs',
    getContents: () => generateTemplateNuxtI18nOptions(ctx, true, nuxt),
  })

  // resources with an `assetKey` ship as server assets read lazily at runtime (see
  // `generateLoaderOptions`) - keeps message data out of the nitro bundle and its build memory
  const assetKeys = new Map(ctx.localeFileMetas.filter(meta => meta.assetKey).map(meta => [meta.path, meta.assetKey!]))
  if (assetKeys.size) {
    const assetsDir = join(nuxt.options.buildDir, 'i18n-assets')
    nuxt.hook('nitro:config', (nitroConfig) => {
      nitroConfig.serverAssets ||= []
      nitroConfig.serverAssets.push({ baseName: 'i18n', dir: assetsDir })
    })
    const writeAsset = (path: string) => writeFileSync(join(assetsDir, assetKeys.get(path)!), readStaticResource(ctx, path))
    // written right before the nitro build - the build dir is cleaned after `modules:done`
    nuxt.hook('nitro:build:before', () => {
      rmSync(assetsDir, { recursive: true, force: true })
      mkdirSync(assetsDir, { recursive: true })
      for (const path of assetKeys.keys()) {
        writeAsset(path)
      }
    })

    if (nuxt.options.dev) {
      /** whether the asset of an edited locale file was rewritten */
      const rewriteAsset = (id: string) => {
        const path = normalize(id)
        if (!assetKeys.has(path)) { return false }
        try {
          writeAsset(path)
          return true
        } catch (err) {
          // a file caught mid-edit, its last readable version stays in place
          logger.warn((err as Error).message)
          return false
        }
      }

      // nothing imports the locale files in the server anymore, so they are watched here. The server
      // reads the rewritten asset by itself (see `readI18nAsset`), reloading it as an edit did before
      // is for what only runs when it starts, like the `typedOptionsAndMessages` type generation
      if (viteEnvironment) {
        nuxt.options.vite.plugins ||= []
        nuxt.options.vite.plugins.push({
          name: 'nuxt-i18n:dev-assets',
          applyToEnvironment: environment => environment.name === 'nitro',
          configureServer(server) {
            server.watcher.add([...assetKeys.keys()])
          },
          hotUpdate({ file }) {
            if (rewriteAsset(file)) {
              this.environment.hot.send({ type: 'full-reload' })
            }
          },
        })
      } else {
        const watchPlugin = createUnplugin(() => ({
          name: 'nuxt-i18n:dev-assets',
          buildStart() {
            for (const path of assetKeys.keys()) {
              this.addWatchFile(path)
            }
          },
          // the rebuild that follows restarts the dev server
          watchChange(id) {
            rewriteAsset(id)
          },
        }))
        nuxt.hook('nitro:config', async (nitroConfig) => {
          nitroConfig.rollupConfig!.plugins = toArray(await nitroConfig.rollupConfig!.plugins || [])
          nitroConfig.rollupConfig!.plugins.push(watchPlugin.rollup())
        })
      }
    }
  }

  addServerTemplate({
    filename: '#internal/i18n-route-resources.mjs',
    getContents: () => nuxt.vfs['#build/i18n-route-resources.mjs'] || '',
  })

  const localeDetector = await resolveLocaleDetectorPath(ctx, nuxt)
  addServerTemplate({
    filename: '#internal/i18n-locale-detector.mjs',
    getContents: () =>
      localeDetector.exists
        ? `export { default as localeDetector } from ${JSON.stringify(localeDetector.path)}`
        : `export const localeDetector = undefined`,
  })

  const sharedComposables = ctx.resolver.resolve('runtime/composables/shared')
  addServerImports([
    { name: 'defineI18nLocale', from: sharedComposables },
    { name: 'defineI18nConfig', from: sharedComposables },
    { name: 'defineI18nLocaleDetector', from: ctx.resolver.resolve('runtime/composables/server') },
  ])

  const h3UtilsExports = await resolveModuleExportNames(resolveModule('@intlify/utils/h3', { url: moduleURL }))
  const intlify = ctx.resolver.resolve('./runtime/server/intlify')
  addServerImports([
    { name: 'useTranslation', from: { nitro2: '@intlify/h3', nitro3: intlify } },
    ...h3UtilsExports.map(name => ({ name, from: { nitro2: '@intlify/utils/h3', nitro3: intlify } })),
  ])

  const plugin = ctx.resolver.resolve('./runtime/server/plugin')
  addNitroPlugin({ nitro2: plugin, nitro3: plugin })

  const messagesHandler = ctx.resolver.resolve('./runtime/server/routes/messages')
  addServerHandler({
    route: `${ctx.options.serverRoutePrefix}/:hash/:locale/messages.json`,
    handler: { nitro2: messagesHandler, nitro3: messagesHandler },
  })

  const serverComposables = ctx.resolver.resolve('./runtime/composables/index-server')
  if (viteEnvironment) {
    // aliases are shared by every vite environment, so `#i18n` is redirected for the nitro one only
    const appComposables = nuxt.options.alias['#i18n']!
    nuxt.options.vite.plugins ||= []
    nuxt.options.vite.plugins.push({
      name: 'nuxt-i18n:server-composables',
      enforce: 'pre',
      applyToEnvironment: environment => environment.name === 'nitro',
      resolveId(id) {
        if (id === '#i18n' || id === appComposables) {
          return this.resolve(serverComposables)
        }
      },
    })
  }

  nuxt.hook('nitro:config', async (nitroConfig) => {
    // inline module runtime in Nitro bundle
    nitroConfig.externals = defu(nitroConfig.externals ?? {}, { inline: [ctx.resolver.resolve('./runtime'), ...ctx.localeFilePaths] })
    nitroConfig.alias!['#i18n-server-runtime'] = serverRuntime
    nitroConfig.rollupConfig!.plugins = toArray(await nitroConfig.rollupConfig!.plugins || [])
    if (serverApi === 'nitro2') {
      // With tracing disabled (dev and prerender), Nitro can externalize local imports
      // as paths that no longer resolve from the generated server bundle (#3890).
      const localeImports = createLocaleInline([
        ...ctx.localeFilePaths,
        ...ctx.vueI18nConfigPaths.map(x => x.path),
        ...(localeDetector.exists ? [localeDetector.path] : []),
      ])
      nitroConfig.externals.inline!.push(localeImports.inline)
      nitroConfig.rollupConfig!.plugins.push(localeImports.plugin)

      // as an external `@intlify/h3` loads a traced `@intlify/utils/h3`, which imports `h3` without declaring it,
      // bundled both use the `h3` of nitro (`@intlify/utils` is listed to not rely on `build.transpile` inlining it).
      // The alias lets server code of the app resolve the auto-imports.
      nitroConfig.externals.inline!.push('@intlify/h3', '@intlify/utils')
      nitroConfig.alias!['@intlify/h3'] = resolveModule('@intlify/h3', { url: moduleURL })
    }
    if (!viteEnvironment) {
      nitroConfig.alias!['#i18n'] = serverComposables
    }

    // type the locale detector file in the server tsconfig, where `#i18n` resolves server composables
    if (localeDetector.path) {
      const relativeDetectorPath = relative(nuxt.options.buildDir, localeDetector.path)
      nuxt.options.typescript.tsConfig.exclude ||= []
      nuxt.options.typescript.tsConfig.exclude.push(relativeDetectorPath)
      nitroConfig.typescript = defu(nitroConfig.typescript ?? {}, { tsConfig: { include: [relativeDetectorPath] } })
    }

    const localePathsByType = getResourcePathsGrouped(ctx.localeFileMetas)
    // install server resource transform plugin for yaml / json5 format
    if (localePathsByType.yaml.length > 0) {
      nitroConfig.rollupConfig!.plugins.push(yamlPlugin({ include: localePathsByType.yaml }))
    }

    if (localePathsByType.json5.length > 0) {
      nitroConfig.rollupConfig!.plugins.push(json5Plugin({ include: localePathsByType.json5 }))
    }
    // the prerender pass builds its own nitro from this config, so this is the only place reaching
    // it - but it runs before the preset is applied, so `staticDeploy` is stale here. Server code
    // reads what derives from it (`__IS_SSG__`, `__I18N_CDN__`) from the app graph instead.
    nitroConfig.replace = Object.assign({}, nitroConfig.replace, getDefineConfig(ctx, true, nuxt))
  })
}

function normalizeModuleId(id: string) {
  const path = id.replace(/\?.*$/, '')
  if (!path.startsWith('file:')) { return normalize(path) }
  try {
    // Nitro can collapse file:/// to file:/. Decode both independently of the host OS.
    const url = new URL(path)
    if (url.protocol !== 'file:' || (url.hostname && url.hostname !== 'localhost') || /%2f|%5c/i.test(url.pathname)) {
      return ''
    }
    return normalize(decodeURIComponent(url.pathname).replace(/^\/(?=[a-z]:\/)/i, ''))
  } catch {
    return ''
  }
}

function getLocaleImports(file: string) {
  if (!/\.[cm]?[jt]sx?$/.test(file)) { return [] }
  try {
    const code = readFileSync(file, 'utf8')
    const { module, errors } = parseSync(file, code)
    if (errors.length) { return [] }

    const imports = new Set<string>()
    for (const { entries, moduleRequest } of module.staticImports) {
      if (entries.length && entries.every(entry => entry.isType)) { continue }
      imports.add(moduleRequest.value)
    }
    for (const { entries } of module.staticExports) {
      for (const entry of entries) {
        if (!entry.isType && entry.moduleRequest) { imports.add(entry.moduleRequest.value) }
      }
    }
    for (const { moduleRequest } of module.dynamicImports) {
      // Oxc only provides a span here. Decode escapes without evaluating expressions.
      const source = code.slice(moduleRequest.start, moduleRequest.end)
      if (!/^['"`]/.test(source)) { continue }
      const parsed = parseSync('specifier.js', source)
      if (parsed.errors.length) { continue }
      const statement = parsed.program.body[0]
      if (statement?.type !== 'ExpressionStatement') { continue }
      const { expression } = statement
      if (expression.type === 'Literal' && typeof expression.value === 'string') {
        imports.add(expression.value)
      } else if (expression.type === 'TemplateLiteral' && !expression.expressions.length) {
        const cooked = expression.quasis[0]?.value.cooked
        if (typeof cooked === 'string') { imports.add(cooked) }
      }
    }
    return imports
  } catch {
    // Virtual or unreadable files are left to Rollup.
    return []
  }
}

function realModulePath(path: string) {
  try {
    return normalize(realpathSync(path))
  } catch {
    // Keep the configured path for files that don't exist yet.
    return path
  }
}

function isLocalImport(id: string, importer: string) {
  if (!isAbsolute(id)) { return false }
  // Locales registered via i18n:registerModule can live in node_modules.
  // Only follow imports there within the same installed package.
  const targetPkg = parseNodeModulePath(id)
  if (!targetPkg.name) { return true }
  const importerPkg = parseNodeModulePath(importer)
  return targetPkg.dir === importerPkg.dir && targetPkg.name === importerPkg.name
}

export function createLocaleInline(entryPaths: string[]) {
  function seed() {
    const paths = new Set<string>()
    for (const entry of entryPaths) {
      const path = normalizeModuleId(entry)
      // Rollup can resolve symlinks before passing the file back as an importer.
      if (path) { paths.add(path).add(realModulePath(path)) }
    }
    return paths
  }

  let inlined = seed()
  let flipped = new Set<string>()
  let activeScan: { inlined: Set<string>, candidates: Set<string> } | null = null
  function inline(id: string, importer?: string) {
    const cleanId = normalizeModuleId(id)
    // Rollup requires a single decision per id, even if a server handler imports it first.
    if (!activeScan) { return inlined.has(cleanId) }
    if (activeScan.inlined.has(cleanId)) { return true }
    if (!importer) { return false }

    const cleanImporter = normalizeModuleId(importer)
    if (!activeScan.inlined.has(cleanImporter) || !isLocalImport(cleanId, cleanImporter)) { return false }
    activeScan.candidates.add(cleanId)
    return true
  }

  const plugin = {
    name: 'nuxt-i18n:locale-imports',
    buildStart: {
      order: 'post',
      async handler() {
        const files = seed()
        const paths = new Set<string>()
        const candidates = new Set<string>()
        activeScan = { inlined: files, candidates }
        try {
          // Traverse resolved files in insertion order. Intermediate ids are only used for matching.
          for (const file of files) {
            paths.add(file)
            for (const specifier of getLocaleImports(file)) {
              if (!specifier || specifier.startsWith('node:')) { continue }
              // Legacy externals can see an extensionless alias before the final id.
              // Keep those intermediate ids only if this resolution stays internal.
              candidates.clear()
              const resolved = await this.resolve(specifier, file)
              if (!resolved || resolved.external) { continue }
              const id = normalizeModuleId(resolved.id)
              if (!isLocalImport(id, file)) { continue }
              const realId = realModulePath(id)
              if (realId !== id && !isLocalImport(realId, realModulePath(file))) { continue }
              files.add(id).add(realId)
              for (const candidate of candidates) { paths.add(candidate) }
            }
          }
          flipped = new Set([...inlined, ...paths].filter(id => inlined.has(id) !== paths.has(id)))
          inlined = paths
        } finally {
          activeScan = null
        }
      },
    },
    // In watch mode an unchanged handler can reuse an old external decision after a locale edit.
    shouldTransformCachedModule({ resolvedSources }) {
      // Returning false would prevent subsequent plugins from checking their own caches.
      if (flipped.size && Object.values(resolvedSources).some(resolved => flipped.has(normalizeModuleId(resolved.id)))) {
        return true
      }
    },
  } satisfies RollupPlugin
  return { inline, plugin }
}

async function resolveLocaleDetectorPath(ctx: ResolvedI18nContext, nuxt: Nuxt) {
  const detector = ctx.i18nLayers.find(l => !!l.i18nDetector)?.i18nDetector
  if (detector == null) { return { path: '', exists: false } }

  const resolved = await resolvePath(detector, { cwd: nuxt.options.rootDir, extensions: EXECUTABLE_EXTENSIONS })
  const exists = existsSync(resolved)
  if (!exists) {
    logger.warn(`localeDetector file '${resolved}' does not exist.`)
  }

  return { path: resolved, exists }
}

function getResourcePathsGrouped(fileMetas: FileMeta[]) {
  return {
    yaml: fileMetas.filter(meta => /\.ya?ml$/.test(meta.path)).map(x => x.path),
    json5: fileMetas.filter(meta => /\.json5?$/.test(meta.path)).map(x => x.path),
  }
}
