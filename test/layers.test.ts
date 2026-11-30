import { describe, expect, test } from 'vitest'
import { applyLayerOptions } from '../src/layers'

import type { Nuxt } from '@nuxt/schema'
import type { I18nNuxtContext } from '../src/context'
import type { LocaleObject, NuxtI18nOptions } from '../src/types'

type RegisterModule = (config: Pick<NuxtI18nOptions, 'langDir' | 'locales'>) => void

function resolveLayerLocales(i18n: NuxtI18nOptions, registered: Parameters<RegisterModule>[0][] = []) {
  const ctx = { options: {}, i18nLayers: [{ i18n, i18nDir: '/project/i18n' }] } as I18nNuxtContext
  const nuxt = {
    callHook: async (_name: string, register: RegisterModule) => registered.forEach(register),
  } as unknown as Nuxt
  return applyLayerOptions(ctx, nuxt) as Promise<LocaleObject[]>
}

describe('applyLayerOptions', () => {
  test('resolves locale files relative to `langDir`', async () => {
    const locales = await resolveLayerLocales({
      langDir: 'lang',
      locales: [{ code: 'en', file: 'en.json' }, { code: 'nl', files: ['nl.json', { path: 'nl-NL.ts', cache: false }] }],
    })

    expect(locales.map(x => x.files)).toEqual([
      [{ path: '/project/i18n/lang/en.json', cache: undefined }],
      [{ path: '/project/i18n/lang/nl.json', cache: undefined }, { path: '/project/i18n/lang/nl-NL.ts', cache: false }],
    ])
  })

  test('(#2999) uses absolute locale files as configured', async () => {
    const locales = await resolveLayerLocales({
      locales: [
        { code: 'en', file: '/project/node_modules/pkg/locales/en.json' },
        { code: 'nl', files: [{ path: '/shared/nl.ts', cache: false }, 'nl.json'] },
      ],
    })

    expect(locales.map(x => x.files)).toEqual([
      [{ path: '/project/node_modules/pkg/locales/en.json', cache: undefined }],
      [{ path: '/shared/nl.ts', cache: false }, { path: '/project/i18n/locales/nl.json', cache: undefined }],
    ])
  })

  test('locale files registered by a module are loaded before those of the project', async () => {
    const locales = await resolveLayerLocales(
      { locales: [{ code: 'en', file: 'en.json' }] },
      [{ langDir: '/module/locales', locales: [{ code: 'en', file: 'en.json' }] }],
    )

    expect(locales[0]!.files).toEqual([
      { path: '/module/locales/en.json', cache: undefined },
      { path: '/project/i18n/locales/en.json', cache: undefined },
    ])
  })
})
