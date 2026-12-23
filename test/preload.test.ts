import { expect, test, vi } from 'vitest'
import { getComposer } from '../src/runtime/compatibility'
import { createPreloadedI18n } from '../src/runtime/preload'

import type { NuxtApp } from '#app'

vi.mock('../src/runtime/context', () => ({}))

test('loads the complete messages when the payload has none', () => {
  const loadMessages = vi.fn()
  const nuxt = {
    payload: { nuxtI18n: { locale: 'en', messages: '{}' } },
    _nuxtI18n: { loaded: new Map(), getLocale: () => 'en', loadMessages },
  } as unknown as NuxtApp
  const { t } = getComposer(createPreloadedI18n(nuxt, { legacy: false, locale: 'en', messages: {}, missingWarn: false } as never))

  expect(t('title')).toBe('title')
  expect(loadMessages).toHaveBeenCalledWith('en')
})

test.each([
  ['a message resolver', { messageResolver: () => 'Resolved' }, 'Resolved'],
  ['messages', { messages: { en: { title: 'Config' } } }, 'Config'],
  ['`flatJson`', { flatJson: true }, 'title'],
])('ignores the payload when the vue-i18n config has %s in the browser only', (_, config, expected) => {
  const nuxt = { payload: { nuxtI18n: { locale: 'en', messages: '{"en":{"title":"File"}}' } } } as unknown as NuxtApp
  const { t } = getComposer(createPreloadedI18n(nuxt, { legacy: false, locale: 'en', messages: {}, missingWarn: false, ...config } as never))

  expect(t('title')).toBe(expected)
  // messages are then loaded while hydrating
  expect(nuxt.payload.nuxtI18n).toBeUndefined()
})

test('only loads the complete messages for a key in an embedded message, not for one missing in a group', () => {
  const loadMessages = vi.fn()
  const nuxt = {
    payload: { nuxtI18n: { locale: 'en', messages: '{"en":{"status":"Status","nav":{"home":"Home"},"nested":null}}' } },
    _nuxtI18n: { loaded: new Map(), getLocale: () => 'en', loadMessages },
  } as unknown as NuxtApp
  const { t } = getComposer(createPreloadedI18n(nuxt, { legacy: false, locale: 'en', messages: {}, missingWarn: false } as never))

  expect(['nav.home', 'nav.absent', 'nested.absent', 'status'].map(key => t(key))).toEqual(['Home', 'nav.absent', 'nested.absent', 'Status'])
  expect(loadMessages).not.toHaveBeenCalled()

  expect(t('status.open')).toBe('status.open')
  expect(loadMessages).toHaveBeenCalledWith('en')
})
