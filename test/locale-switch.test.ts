import { describe, expect, test, vi } from 'vitest'
import { loadAndSetLocale } from '../src/runtime/utils'

import type { NuxtApp } from '#app'

vi.stubGlobal('__I18N_ROUTING__', false)
vi.stubGlobal('__I18N_PRELOAD__', false)
vi.mock('../src/runtime/context', () => ({ useNuxtI18nContext: (nuxt: NuxtApp) => nuxt._nuxtI18n }))

/** an app past its initial load, `loads` settle the message loads in the order they were started */
function createApp() {
  const loads: ((complete?: boolean) => void)[] = []
  let current = 'en'
  const ctx = {
    initial: false,
    vueI18n: {},
    loaded: new Map([['en', true]]),
    getLocale: () => current,
    isInitialLoad: () => false,
    loadMessages: vi.fn((locale: string) => new Promise<void>((resolve) => {
      loads.push((complete = true) => { ctx.loaded.set(locale, complete); resolve() })
    })),
    setLocaleSuspend: async (locale: string) => { current = locale },
  }
  return { nuxt: { _nuxtI18n: ctx, callHook: async () => {} } as unknown as NuxtApp, ctx, loads }
}

describe('switching without routing', () => {
  test.each([['first', [0, 1]], ['last', [1, 0]]])('returning to the current locale wins when its messages load %s', async (_, order) => {
    const { nuxt, ctx, loads } = createApp()
    const switches = [loadAndSetLocale(nuxt, 'fr')]
    await vi.waitFor(() => expect(loads).toHaveLength(1))
    switches.push(loadAndSetLocale(nuxt, 'en'))
    await vi.waitFor(() => expect(loads).toHaveLength(2))

    for (const i of order) {
      loads[i]!()
      await new Promise(resolve => setTimeout(resolve))
    }
    await Promise.all(switches)

    expect(ctx.getLocale()).toBe('en')
  })

  test('selecting the current locale again loads its messages after a failure', async () => {
    const { nuxt, ctx, loads } = createApp()
    for (const complete of [false, true]) {
      const switched = loadAndSetLocale(nuxt, 'fr')
      await vi.waitFor(() => expect(loads).toHaveLength(complete ? 2 : 1))
      loads.at(-1)!(complete)
      await switched
    }
    await loadAndSetLocale(nuxt, 'fr')

    expect(ctx.loadMessages).toHaveBeenCalledTimes(2)
  })
})
