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
