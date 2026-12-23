import { expect, test } from 'vitest'
import { createCatalog, findMessageKeys } from '../src/transform/message-keys'

const catalog = createCatalog([{ posts: '', status: { open: '', closed: '' }, nav: { home: '' }, 'state.on': '', 'state.off': '' }])
const find = (code: string) => [...findMessageKeys(code, catalog)]

test('finds known keys in any string', () => {
  expect(find(`const items = ['nav.home', "posts"]`)).toEqual(['nav.home', 'posts'])
  expect(find('const key = `posts`, text = "it\'s", other = \'nav.home\'')).toEqual(['posts', 'nav.home'])
})

test('finds the group a key is put together from', () => {
  expect(find('t(`status.${state}`); t(\'nav.\' + name)')).toEqual(['status', 'nav'])
})

test('finds each of the flat keys one is put together from', () => {
  expect(find('t(`state.${state}`)')).toEqual(['state.on', 'state.off'])
})

test('finds unknown keys passed to translation functions', () => {
  expect(find(`_ctx.$t("a"); _unref(t)('b'); i18n.global.te(\`c\`); emit('d')`)).toEqual(['a', 'b', 'c'])
})

test('does not include a group named like another string', () => {
  expect(find(`const tag = 'nav'`)).toEqual([])
})
