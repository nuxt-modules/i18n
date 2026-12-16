import { describe, expect, test } from 'vitest'
import { scanMessageKeys } from '../src/transform/message-keys'
import { trackKeys } from '../src/runtime/server/utils/messages-utils'

describe('scanMessageKeys', () => {
  const scan = (code: string) => {
    const { strings, args, patterns } = scanMessageKeys(code, 'module.js')
    return { strings: [...strings], args: [...args], patterns: [...patterns] }
  }

  test('finds the keys passed to translation functions', () => {
    expect(scan(`t('a'); _ctx.$t("b"); i18n.global.te(\`c\`); _unref(tm)('d'); other('e')`)).toMatchObject({
      strings: ['a', 'b', 'c', 'd', 'e'],
      args: ['a', 'b', 'd'],
    })
  })

  test('finds partially known keys', () => {
    expect(scan(`t(\`status.\${state}.text\`); t('tab.' + name); t(prefix + '.title')`).patterns).toEqual([
      'status\\..+\\.text', 'tab\\..+', '.+\\.title',
    ])
    // would match every key
    expect(scan('t(`${a}.${b}`); t(a + b)').patterns).toEqual([])
  })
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
