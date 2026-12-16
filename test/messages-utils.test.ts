import { describe, expect, test } from 'vitest'
import { getNestedValue, pickNested, setNestedValue } from '../src/runtime/server/utils/messages-utils'

describe('getNestedValue', () => {
  const obj = { a: { b: { c: 1 } }, d: 'x' }

  test('resolves dot-notation paths', () => {
    expect(getNestedValue(obj, 'a.b.c')).toBe(1)
    expect(getNestedValue(obj, 'a.b')).toEqual({ c: 1 })
    expect(getNestedValue(obj, 'd')).toBe('x')
  })

  test('returns undefined for missing or non-object paths', () => {
    expect(getNestedValue(obj, 'a.x')).toBeUndefined()
    expect(getNestedValue(obj, 'd.e')).toBeUndefined()
    expect(getNestedValue(obj, 'a.b.c.d')).toBeUndefined()
  })
})

describe('setNestedValue', () => {
  test('creates intermediate objects', () => {
    const target: Record<string, unknown> = {}
    setNestedValue(target, 'a.b.c', 1)
    expect(target).toEqual({ a: { b: { c: 1 } } })
  })

  test('preserves sibling values', () => {
    const target = { a: { keep: true } }
    setNestedValue(target, 'a.b', 1)
    expect(target).toEqual({ a: { keep: true, b: 1 } })
  })
})

describe('pickNested', () => {
  const messages = { nav: { home: 'Home', about: 'About' }, footer: { legal: 'Legal' }, title: 'Site' }

  test('picks nested keys with dot notation', () => {
    expect(pickNested(['nav.home', 'title'], messages)).toEqual({ nav: { home: 'Home' }, title: 'Site' })
  })

  test('a key under a parent picked before it leaves the source untouched', () => {
    const frozen = Object.freeze({ nav: Object.freeze({ home: 'Home', about: 'About' }), title: 'Site' })
    expect(pickNested(['nav', 'nav.home', 'title'], frozen)).toEqual({ nav: { home: 'Home', about: 'About' }, title: 'Site' })
    // a parent picked after one of its keys still brings the others
    expect(pickNested(['nav.home', 'nav', 'nav.home'], frozen)).toEqual({ nav: { home: 'Home', about: 'About' } })
  })

  test('a key named like an inherited member is picked like any other', () => {
    const source = { form: { constructor: { label: 'Label' } } }
    expect(pickNested(['form.constructor.label'], source)).toEqual(source)
    expect(Object).not.toHaveProperty('label')
    expect(pickNested(['toString', 'form.valueOf'], source)).toEqual({})
  })

  test('picks the keys vue-i18n resolves in other ways than a dot path', () => {
    const source = { 'list': { items: ['a', 'b'], other: 'c' }, 'A sentence. With dots.': 'Text', 'x.y': 'Flat' }
    expect(pickNested(['list.items[1]'], source)).toEqual({ list: { items: ['a', 'b'] } })
    expect(pickNested(['A sentence. With dots.', 'x.y'], source)).toEqual({ 'A sentence. With dots.': 'Text', 'x.y': 'Flat' })
    expect(pickNested(['missing[0]', '[0]'], source)).toEqual({})

    // the path wins over the literal key when it resolves, which is left to vue-i18n on the client
    expect(pickNested(['list[0]'], { 'list': ['First'], 'list[0]': 'Literal' })).toEqual({ 'list': ['First'], 'list[0]': 'Literal' })
    expect(pickNested(['list[0]'], { 'list[0]': 'Literal' })).toEqual({ 'list[0]': 'Literal' })

    // vue-i18n does not parse this path
    const quoted = { 'Don\'t': { stop: 'Nested' }, 'Don\'t.stop': 'Literal' }
    expect(pickNested(['Don\'t.stop'], quoted)).toEqual(quoted)

    const unresolved = { 'nav': { home: null, about: 'Nested' }, 'nav.home': 'Home', 'nav.about': 'About' }
    expect(pickNested(['nav.home', 'nav.about'], unresolved)).toEqual({ 'nav': { about: 'Nested' }, 'nav.home': 'Home', 'nav.about': 'About' })
  })

  test('skips keys missing from the source', () => {
    expect(pickNested(['nav.missing', 'nope'], messages)).toEqual({})
  })
})
