import { resolveModuleExportNames } from 'mlly'
import { defu } from 'defu'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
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
import { dirname, isAbsolute, join, normalize, relative } from 'pathe'
import { logger, toArray } from './utils'
import { EXECUTABLE_EXTENSIONS, EXECUTABLE_EXT_RE } from './constants'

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
    // whole directories, what locale files and configs import is otherwise externalized with a broken path (#3890)
    // data files import nothing, packages have their imports traced and can rely on their own location
    const importDirs = ctx.localeFilePaths.filter(path => EXECUTABLE_EXT_RE.test(path) && !path.includes('/node_modules/')).map(dirname)
    const i18nDirs = new Set([...ctx.i18nLayers.map(l => l.i18nDir), ...importDirs])
    const isI18nPath = createPathMatcher([...i18nDirs], [localeDetector.path, ...ctx.localeFilePaths, ...ctx.vueI18nConfigPaths.map(x => x.path)])
    // inline module runtime in Nitro bundle
    nitroConfig.externals = defu(nitroConfig.externals ?? {}, { inline: [ctx.resolver.resolve('./runtime'), isI18nPath] })
    nitroConfig.alias!['#i18n-server-runtime'] = serverRuntime
    if (serverApi === 'nitro2') {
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

    nitroConfig.rollupConfig!.plugins = (await nitroConfig.rollupConfig!.plugins) || []
    nitroConfig.rollupConfig!.plugins = toArray(nitroConfig.rollupConfig!.plugins)

    if (serverApi === 'nitro2') {
      nitroConfig.rollupConfig!.plugins.push(brokenImportsPlugin(isI18nPath, nuxt.options.rootDir))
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

/**
 * Matches the given files and everything in the given directories, except for dependencies installed in these
 */
export function createPathMatcher(dirs: string[], files: string[]) {
  return (id: string) => {
    const path = normalize(id)
    return files.includes(path) || dirs.some(dir => path.startsWith(dir + '/') && !path.includes('/node_modules/', dir.length))
  }
}

/**
 * Warns about relative imports from i18n files that nitro 2 externalizes in dev and prerender (#3890)
 */
export function brokenImportsPlugin(isI18nPath: (id: string) => boolean, rootDir: string): RollupPlugin {
  return {
    name: 'nuxt-i18n:broken-imports',
    moduleParsed({ id, importedIdResolutions }) {
      if (!isI18nPath(id)) { return }
      for (const imported of importedIdResolutions) {
        // working externals are a package name or `file:` url, an absolute path gets rewritten to a broken relative one
        if (!imported.external || !isAbsolute(imported.id) || isI18nPath(imported.id)) { continue }
        logger.warn(
          `\`${relative(rootDir, id)}\` imports \`${relative(rootDir, imported.id)}\` from outside the i18n directory using a relative path, this fails in development and when prerendering. `
          + `Use an alias such as \`~~/\` or move the file into the i18n directory.`,
        )
      }
    },
  }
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
