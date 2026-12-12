import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'pathe'
import { describe, expect, onTestFinished, test } from 'vitest'
import { createLocaleInlineMatcher } from '../src/nitro'

describe('Nitro locale imports', () => {
  test('follows resolved imports across queries and normalized file URLs', () => {
    const inline = createLocaleInlineMatcher(['/app/my locales/en.js?entry'])

    expect(inline('file:/app/my%20locales/en.js')).toBe(true)
    expect(inline('file://localhost/app/common.js?v=1', '/app/my locales/en.js?raw')).toBe(true)
    expect(inline('/app/shared/../nested.js', 'file:/app/common.js?import')).toBe(true)
    expect(inline('/app/nested.js')).toBe(true)
  })

  test('rejects remote file URLs, malformed escapes and encoded path separators', () => {
    const entry = '/app/en.js'
    const inline = createLocaleInlineMatcher([entry])

    for (const id of ['file://remote/app/en.js', 'file:/app/%ZZ.js', 'file:///app%2Fen.js', 'file:/app%5cen.js']) {
      expect(inline(id, entry)).toBe(false)
      expect(inline('/app/helper.js', id)).toBe(false)
    }
  })

  test('seeds both the configured and resolved entry under a symlink', () => {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'nuxt-i18n-')))
    onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }))
    const dir = join(root, 'app')
    const link = join(root, 'linked')
    mkdirSync(dir)
    writeFileSync(join(dir, 'localeDetector.js'), '')
    symlinkSync(dir, link, 'junction')
    onTestFinished(() => unlinkSync(link))

    const entry = join(link, 'localeDetector.js')
    const resolved = join(dir, 'localeDetector.js')
    const inline = createLocaleInlineMatcher([entry])
    expect(inline(entry)).toBe(true)
    expect(inline(resolved)).toBe(true)
    expect(inline(join(dir, 'helper.js'), resolved)).toBe(true)
  })

  test('matches Windows paths and drive letters in file URLs', () => {
    const inline = createLocaleInlineMatcher(['C:\\app\\en.js'])

    expect(inline('file:///C:/app/common.js', 'file:/C:/app/en.js?entry')).toBe(true)
    expect(inline('C:\\app\\nested.js', 'C:/app/common.js')).toBe(true)
    expect(inline('file:/c:/app/nested.js')).toBe(true)
  })

  test('leaves unrelated files, unresolved imports and npm dependencies external', () => {
    const entry = '/app/i18n/en.js'
    const inline = createLocaleInlineMatcher([entry])

    expect(inline('/app/other.js')).toBe(false)
    expect(inline('/app/shared.js', '/app/other.js')).toBe(false)
    for (const id of ['./common', 'node:fs', 'defu', import.meta.resolve('defu'), '/app/node_modules/defu/dist/defu.mjs']) {
      expect(inline(id, entry)).toBe(false)
      expect(inline('/app/shared.js', id)).toBe(false)
    }
  })

  test('locales from i18n:registerModule stay within their installed package boundary', () => {
    const pkg = '/app/node_modules/@scope/module'
    const entry = pkg + '/i18n/en.js'
    const inline = createLocaleInlineMatcher([entry])
    const helper = pkg + '/shared/helper.js'

    expect(inline(helper, entry)).toBe(true)
    expect(inline(pkg + '/shared/nested.js', helper)).toBe(true)
    expect(inline('/app/node_modules/@scope/other/index.js', helper)).toBe(false)
    expect(inline(pkg + '/node_modules/@scope/module/index.js', helper)).toBe(false)
  })
})
