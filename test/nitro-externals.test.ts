import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { dirname, join, resolve } from 'pathe'
import { describe, expect, onTestFinished, test, vi } from 'vitest'
import { createLocaleInline } from '../src/nitro'

function createFiles(files: Record<string, string>) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'nuxt-i18n-')))
  onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }))
  for (const [path, contents] of Object.entries(files)) {
    const file = join(root, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, contents)
  }
  return root
}

function resolveRelative(specifier: string, importer: string) {
  return { id: resolve(dirname(importer), specifier) }
}

describe('Nitro locale imports', () => {
  test('collects transitive runtime imports before any server handler resolves them', async () => {
    const root = createFiles({
      'en.ts': `
        import type { T } from './types'
        import { type A } from './types-only'
        import { type B, common } from './common.js'
        import './side-effect.js'
        export type { C } from './more-types'
        export * from './all.mjs'
        import('./single\\x2ejs')
        import("./double.js")
        import(\`./template.js\`)
        import(\`./\${locale}.js\`)
        import('./computed' + '.js')
        import('node:fs')
        import('')
      `,
      'common.js': "export { default as common } from './nested.js'",
      'nested.js': "import './en.ts'"
    })
    const entry = join(root, 'en.ts')
    const server = join(root, 'server/api/translation.js')
    const { inline, plugin } = createLocaleInline([entry])
    const resolver = vi.fn(resolveRelative)

    expect(inline(entry)).toBe(true)
    expect(inline(join(root, 'common.js'), entry)).toBe(false)
    await plugin.buildStart.handler.call({ resolve: resolver })

    const imports = ['common.js', 'side-effect.js', 'all.mjs', 'single.js', 'double.js', 'template.js', 'nested.js']
    expect(resolver.mock.calls.map(([id]) => id).sort()).toEqual([...imports, 'en.ts'].map(id => './' + id).sort())
    for (const file of imports) {
      const id = join(root, file)
      expect(inline(id, server)).toBe(true)
      expect(inline(id)).toBe(true)
    }
    expect(inline(join(root, 'unrelated.js'), entry)).toBe(false)
  })

  test('commits intermediate alias ids only for local resolutions and refreshes them on rebuild', async () => {
    const root = createFiles({ 'en.js': "import 'missing'; import 'external'; import 'defu'; import '~~/shared/alias-helper'" })
    const entry = join(root, 'en.js')
    const alias = join(root, 'shared/alias-helper')
    const dependency = import.meta.resolve('defu')
    const { inline, plugin } = createLocaleInline([entry])
    await plugin.buildStart.handler.call({
      resolve(specifier: string, importer: string) {
        const id = join(root, specifier.replace('~~/', ''))
        expect(inline(id, join(root, 'other.js'))).toBe(false)
        if (specifier === 'defu') {
          expect(inline(specifier, importer)).toBe(false)
          expect(inline(dependency, importer)).toBe(false)
          return { id: dependency }
        }
        expect(inline(id, importer)).toBe(true)
        if (specifier === 'missing') { return null }
        return { id: id + '.js', external: specifier === 'external' }
      }
    })

    expect(inline(alias)).toBe(true)
    expect(inline(alias + '.js')).toBe(true)
    for (const id of [join(root, 'missing'), join(root, 'external'), join(root, 'external.js'), dependency]) {
      expect(inline(id, entry)).toBe(false)
    }

    writeFileSync(entry, "import './replacement.js'")
    await plugin.buildStart.handler.call({ resolve: resolveRelative })
    expect(inline(alias)).toBe(false)
    expect(inline(alias + '.js', entry)).toBe(false)
    expect(inline(join(root, 'replacement.js'))).toBe(true)
  })

  test('matches a redirected id without following imports from the file it replaced', async () => {
    const root = createFiles({
      'en.js': "import './redirect.js'",
      'redirect.js': "import './unused.js'",
      'target.js': "import './nested.js'"
    })
    const { inline, plugin } = createLocaleInline([join(root, 'en.js')])
    await plugin.buildStart.handler.call({
      resolve(specifier: string, importer: string) {
        const { id } = resolveRelative(specifier, importer)
        if (specifier !== './redirect.js') { return { id } }
        expect(inline(id, importer)).toBe(true)
        return { id: join(root, 'target.js') }
      }
    })

    expect(inline(join(root, 'redirect.js'))).toBe(true)
    expect(inline(join(root, 'nested.js'))).toBe(true)
    expect(inline(join(root, 'unused.js'))).toBe(false)
  })

  test('invalidates cached importers only when a locale adds or removes their dependency', async () => {
    const initial = "import './stable.js'"
    const root = createFiles({ 'en.js': initial, 'stable.js': '', 'shared helper.js': '' })
    const entry = join(root, 'en.js')
    const helper = join(root, 'shared helper.js')
    const { plugin } = createLocaleInline([entry])
    const scan = () => plugin.buildStart.handler.call({ resolve: resolveRelative })
    const invalidates = (id: string) => plugin.shouldTransformCachedModule({
      resolvedSources: { dependency: { id } }
    } as Parameters<typeof plugin.shouldTransformCachedModule>[0])

    await scan()
    expect(invalidates(helper)).toBeUndefined()
    for (const contents of [initial + "; import './shared helper.js'", initial]) {
      writeFileSync(entry, contents)
      await scan()
      expect(invalidates(helper)).toBe(true)
      expect(invalidates(pathToFileURL(helper).href)).toBe(true)
      expect(invalidates(join(root, 'stable.js'))).toBeUndefined()
      expect(invalidates(join(root, 'unrelated.js'))).toBeUndefined()
    }

    await scan()
    expect(invalidates(helper)).toBeUndefined()
  })

  test('discards a partial scan and restores id-only matching when resolution fails', async () => {
    const root = createFiles({ 'en.js': "import './first.js'; import './second.js'" })
    const entry = join(root, 'en.js')
    const { inline, plugin } = createLocaleInline([entry])
    await expect(plugin.buildStart.handler.call({
      resolve(specifier: string, importer: string) {
        if (specifier === './second.js') { throw new Error('resolution failed') }
        return resolveRelative(specifier, importer)
      }
    })).rejects.toThrow('resolution failed')

    expect(inline(entry)).toBe(true)
    expect(inline(join(root, 'first.js'))).toBe(false)
    expect(inline(join(root, 'other.js'), entry)).toBe(false)
  })

  test('normalizes queries, abbreviated file URLs and Windows drive letters', async () => {
    const root = createFiles({ 'my locales/en.js': "import './common.js'" })
    const entry = join(root, 'my locales/en.js')
    const url = pathToFileURL(entry).href
    const { inline, plugin } = createLocaleInline([entry + '?entry', 'C:\\app\\en.js'])
    expect(inline(url.replace('file:///', 'file:/'))).toBe(true)
    expect(inline('file:/c:/app/en.js')).toBe(true)
    expect(inline('file:///C:/app/en.js?raw')).toBe(true)

    await plugin.buildStart.handler.call({
      resolve: () => ({ id: url.replace('file:///', 'file://localhost/').replace('en.js', 'common.js?v=1') })
    })
    expect(inline(join(root, 'my locales/common.js'))).toBe(true)
    expect(inline(url.replace('en.js', 'shared/../common.js?import'))).toBe(true)
  })

  test('rejects remote file URLs, malformed escapes and encoded path separators', () => {
    const entry = '/app/en.js'
    const { inline } = createLocaleInline([entry])
    for (const id of ['file://remote/app/en.js', 'file:/app/%ZZ.js', 'file:///app%2Fen.js', 'file:/app%5cen.js']) {
      expect(inline(id, entry)).toBe(false)
      expect(inline('/app/helper.js', id)).toBe(false)
    }
  })

  test('includes symlinked entries and helpers but excludes links into other packages', async () => {
    const root = createFiles({
      'app/localeDetector.js': "import './helper.js'; import './dependency/index.js'",
      'app/helper.js': '',
      'node_modules/other/index.js': ''
    })
    const dir = join(root, 'app')
    const link = join(root, 'linked')
    symlinkSync(dir, link, 'junction')
    onTestFinished(() => unlinkSync(link))
    symlinkSync(join(root, 'node_modules/other'), join(dir, 'dependency'), 'junction')
    onTestFinished(() => unlinkSync(join(dir, 'dependency')))

    const { inline, plugin } = createLocaleInline([join(link, 'localeDetector.js')])
    expect(inline(join(link, 'localeDetector.js'))).toBe(true)
    expect(inline(join(dir, 'localeDetector.js'))).toBe(true)
    await plugin.buildStart.handler.call({ resolve: (specifier: string) => ({ id: join(link, specifier) }) })
    expect(inline(join(link, 'helper.js'))).toBe(true)
    expect(inline(join(dir, 'helper.js'))).toBe(true)
    expect(inline(join(link, 'dependency/index.js'))).toBe(false)
    expect(inline(join(root, 'node_modules/other/index.js'))).toBe(false)
  })

  test('locales from i18n:registerModule stay within their installed package boundary', async () => {
    const root = createFiles({
      'node_modules/@scope/module/i18n/en.js': "import '../shared/helper.js'",
      'node_modules/@scope/module/shared/helper.js': `
        import './nested.js'
        import '../../other/index.js'
        import '../node_modules/@scope/module/index.js'
      `
    })
    const pkg = join(root, 'node_modules/@scope/module')
    const { inline, plugin } = createLocaleInline([join(pkg, 'i18n/en.js')])
    await plugin.buildStart.handler.call({
      resolve(specifier: string, importer: string) {
        const { id } = resolveRelative(specifier, importer)
        expect(inline(id, importer)).toBe(!specifier.endsWith('index.js'))
        return { id }
      }
    })

    expect(inline(join(pkg, 'shared/helper.js'))).toBe(true)
    expect(inline(join(pkg, 'shared/nested.js'))).toBe(true)
    expect(inline(join(root, 'node_modules/@scope/other/index.js'))).toBe(false)
    expect(inline(join(pkg, 'node_modules/@scope/module/index.js'))).toBe(false)
  })
})
