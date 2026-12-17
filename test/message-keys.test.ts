import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'pathe'
import { describe, expect, onTestFinished, test } from 'vitest'
import { MessageKeysPlugin, scanMessageKeys } from '../src/transform/message-keys'
import { trackKeys } from '../src/runtime/server/utils/messages-utils'

describe('scanMessageKeys', () => {
  const scan = (code: string) => {
    const { strings, args, patterns } = scanMessageKeys(code, 'module.js')
    return { strings: [...strings], args: [...args], patterns: [...patterns] }
  }

  test('finds the keys passed to translation functions', () => {
    expect(scan(`t('a'); _ctx.$t("b"); i18n.global.te(\`c\`); _unref(tm)('d'); other('e')`)).toMatchObject({
      strings: ['a', 'b', 'c', 'd', 'e'],
      args: ['a', 'b', 'c', 'd'],
    })
  })

  test('finds partially known keys', () => {
    expect(scan(`t(\`status.\${state}.text\`); t('tab.' + name); t(prefix + '.title')`).patterns).toEqual([
      'status\\..*\\.text', 'tab\\..*', '.*\\.title',
    ])
    // would match every key
    expect(scan('t(`${a}.${b}`); t(a + b)').patterns).toEqual([])
  })
})

test('MessageKeysPlugin only stops at the templates of nuxt which import every page', () => {
  const buildDir = mkdtempSync(join(tmpdir(), 'i18n-message-keys-'))
  onTestFinished(() => rmSync(buildDir, { recursive: true }))
  const template = `virtual:nuxt:${encodeURIComponent('#build/routes.mjs')}`
  const modules: Record<string, { code: string, imports: string[], isEntry?: boolean }> = {
    '/app/entry.ts': { code: `t('entry')`, imports: [template], isEntry: true },
    [template]: { code: '', imports: ['/app/page.vue'] },
    '/app/page.vue': { code: `t('page')`, imports: ['/app/utils/routes.ts'] },
    '/app/utils/routes.ts': { code: '', imports: ['/app/utils/labels.ts'] },
    '/app/utils/labels.ts': { code: `t('label')`, imports: [] },
  }

  const plugin = MessageKeysPlugin({ localeFileMetas: [] } as never, { options: { buildDir } } as never) as any
  plugin.configResolved({ root: '/app' })
  for (const id in modules) { plugin.transform(modules[id]!.code, id) }
  plugin.generateBundle.call({
    getModuleIds: () => Object.keys(modules),
    getModuleInfo: (id: string) => ({ isEntry: !!modules[id]!.isEntry, importedIds: modules[id]!.imports, dynamicallyImportedIds: [] }),
  })

  const manifest = JSON.parse(readFileSync(join(buildDir, 'i18n-message-keys.json'), 'utf8'))
  const toKeys = (indexes: number[]) => indexes.map(i => manifest.keys[i])
  expect(toKeys(manifest.shared)).toEqual(['entry'])
  expect(toKeys(manifest.modules['page.vue'])).toEqual(['page', 'label'])
})

describe('trackKeys', () => {
  const track = (keys: string[], messages: Record<string, unknown>) => {
    const tracked: string[] = []
    trackKeys(keys, ['fr', 'en'], messages, (key, locale) => tracked.push(`${locale}:${key}`))
    return tracked
  }

  test('tracks a key in the locale it resolves in', () => {
    const messages = { fr: { a: 'A' }, en: { a: 'A', b: 'B' } }
    expect(track(['a', 'b', 'c'], messages)).toEqual(['fr:a', 'en:b'])
  })

  test('tracks objects in every locale, these can be completed by a fallback', () => {
    expect(track(['group'], { fr: { group: { a: 'A' } }, en: { group: { b: 'B' } } })).toEqual(['fr:group', 'en:group'])
  })

  test('tracks linked messages in the locale of the message linking to these', () => {
    const messages = { fr: { target: 'FR' }, en: { target: 'EN', link: 'See @:target and @.upper:{\'other key\'}', 'other key': 'Other' } }
    expect(track(['link'], messages)).toEqual(['en:link', 'en:target', 'en:other key'])
    // compiled by the bundler
    const link = { t: 0, b: { t: 2, i: [{ t: 6, k: { t: 7, v: 'target' } }] } }
    expect(track(['link'], { en: { link, target: 'EN' } })).toEqual(['en:link', 'en:target'])
  })

  test('handles messages linking to each other', () => {
    expect(track(['a'], { fr: { a: '@:b', b: '@:a' } })).toEqual(['fr:a', 'fr:b'])
  })
})
