import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'pathe'
import { buildNuxt, loadNuxt } from '@nuxt/kit'
import { expect, onTestFinished, test } from 'vitest'

// Keep the app outside the module's transpiled directory. Installing a local Nuxt
// module in the app would also inline the entire project and hide broken imports.
function createApp() {
  // Match Rollup's paths even when Windows CI uses a short temp path such as RUNNER~1.
  const workspace = realpathSync.native(mkdtempSync(join(tmpdir(), 'nuxt-i18n-')))
  const rootDir = join(workspace, 'app')
  const modules = join(workspace, 'node_modules')
  const i18n = join(rootDir, 'node_modules/@nuxtjs/i18n')
  onTestFinished(() => {
    for (const link of [i18n, modules]) {
      if (lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) { unlinkSync(link) }
    }
    rmSync(workspace, { recursive: true, force: true, maxRetries: 3 })
  })
  symlinkSync(resolve(import.meta.dirname, '../../node_modules'), modules, 'junction')
  mkdirSync(dirname(i18n), { recursive: true })
  symlinkSync(resolve(import.meta.dirname, '../..'), i18n, 'junction')

  const files = {
    'package.json': JSON.stringify({ type: 'module' }),
    'nuxt.config.js': `export default defineNuxtConfig({
      modules: ['@nuxtjs/i18n'],
      i18n: {
        defaultLocale: 'en',
        detectBrowserLanguage: false,
        locales: [{ code: 'en', file: 'en/index.js' }, { code: 'fr', file: 'fr/index.js' }],
        experimental: { localeDetector: './localeDetector.js' }
      }
    })`,
    'app/app.vue': '<template><main>{{ $t("message") }}</main></template>',
    'i18n/locales/en/index.js': `
      import common from './common'
      import helper from '../shared/helper.js'
      import alias from '~~/shared/alias-helper'
      import sub from './sub'
      export default defineI18nLocale(() => ({ message: [common, helper, alias, sub].join(' ') }))
    `,
    'i18n/locales/en/common.js': "export { default } from './nested.js'",
    'i18n/locales/en/nested.js': "export default 'nested'",
    'i18n/locales/shared/helper.js': "export { default } from './sibling.js'",
    'i18n/locales/shared/sibling.js': "export default 'shared'",
    'shared/alias-helper.js': "export { default } from './deep.js'",
    'shared/deep.js': "export default 'alias'",
    'i18n/locales/en/sub/index.js': "export { default } from './child.js'",
    'i18n/locales/en/sub/child.js': "export default 'directory'",
    'i18n/locales/fr/index.js': `
      import common from './common.js'
      export default { ...common }
    `,
    'i18n/locales/fr/common.js': "export default { message: 'bonjour' }",
    'i18n/i18n.config.js': `
      import config from './config.js'
      export default defineI18nConfig(() => ({ fallbackLocale: 'fr', messages: { en: { config } } }))
    `,
    'i18n/config.js': "export default 'config'",
    'i18n/localeDetector.js': `
      import locale from './locale.js'
      export default defineI18nLocaleDetector(() => locale)
    `,
    'i18n/locale.js': "export default 'en'",
    'server/api/translation.json.js': `export default defineEventHandler(async event => {
      const t = await useTranslation(event)
      return [t('message'), t('message', {}, { locale: 'fr' }), t('config')]
    })`
  }
  for (const [path, contents] of Object.entries(files)) {
    const file = join(rootDir, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, contents)
  }
  const resources = Object.keys(files).filter(file => file.startsWith('i18n/') || file.startsWith('shared/'))
  return { rootDir, resources }
}

test.each([
  { mode: 'dev', legacyExternals: false },
  { mode: 'dev', legacyExternals: true },
  { mode: 'generate', legacyExternals: false }
])('(#3890) Nitro bundles local i18n imports in $mode (legacyExternals=$legacyExternals)', async ({ mode, legacyExternals }) => {
  const { rootDir, resources } = createApp()
  const dev = mode === 'dev'
  const route = '/api/translation.json'
  // An external import with an explicit extension can still resolve on disk.
  // Check that Rollup actually saw every file, including the transitive imports.
  const missing = new Set(resources)
  const nuxt = await loadNuxt({
    rootDir,
    dev,
    overrides: {
      _generate: !dev,
      nitro: {
        static: !dev,
        experimental: { legacyExternals },
        prerender: { routes: [route] },
        rollupConfig: {
          plugins: [{
            name: 'check-i18n-imports',
            moduleParsed({ id }) {
              missing.delete(relative(rootDir, id))
            }
          }]
        }
      }
    }
  })
  try {
    await buildNuxt(nuxt)
    let result
    if (dev) {
      const { url } = await nuxt.server!.listen(0, { hostname: '127.0.0.1', showURL: false })
      const response = await fetch(new URL(route, url))
      result = await response.json()
    } else {
      result = JSON.parse(readFileSync(join(rootDir, '.output/public', route), 'utf8'))
    }
    expect(result).toEqual(['nested shared alias directory', 'bonjour', 'config'])
    expect([...missing]).toEqual([])
  } finally {
    await nuxt.close()
  }
})
