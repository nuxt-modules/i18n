import { test, expect, describe } from 'vitest'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setup, $fetch, fetch, useTestContext } from '../utils'
import { renderPage } from '../helper'

describe('lazy loading (dev mode + app directory)', async () => {
  await setup({
    rootDir: fileURLToPath(new URL(`../fixtures/lazy`, import.meta.url)),
    browser: true,
    dev: true
  })

  test('(#4049) dynamic locale files are loaded during dev SSR', async () => {
    const html: string = await $fetch('/en-GB')
    // dynamic `.js` locale file fetching `/api/en-GB`
    expect(html).toContain('Profile1')
    // static `.ts` locale file
    expect(html).toContain('Profile2')
    // dynamic locale file using `useRuntimeConfig`
    expect(html).toContain('runtime-config-value')
  })

  test('(#4171) `useI18n()` outside of a component explains the alternative', async () => {
    const res = await fetch('/en-GB?useI18n', { headers: { accept: 'application/json' } })
    const error = await res.json()
    expect(error.message).toContain('use `useNuxtApp().$i18n` instead')
    expect(error.message).toMatch(/while running route middleware `.*middleware\/use-i18n\.global\.ts`/)
    // trace starts at the caller
    expect(error.stack[1]).toContain('middleware/use-i18n.global.ts')
  })

  test('(#4176) static locale files are read as server assets instead of bundled', async () => {
    const messages = await $fetch<Record<string, Record<string, string>>>('/_i18n/dev/fr/messages.json')
    expect(messages.fr!.home).toBe('Accueil')

    const bundle = join(useTestContext().nuxt!.options.buildDir, 'dev/index.mjs')
    expect(readFileSync(bundle, 'utf8')).not.toContain('Accueil')
  })

  test('(#4187) switching back to a locale only merges files whose messages can have changed', async () => {
    const { page } = await renderPage('/')
    await page.waitForFunction(() => window.useNuxtApp?.().isHydrating === false)

    // the merges as an app wrapping the method would see them
    await page.evaluate(() => {
      const i18n = window.useNuxtApp().$i18n
      const merge = i18n.mergeLocaleMessage.bind(i18n)
      window.__merges = []
      i18n.mergeLocaleMessage = (locale, message) => {
        window.__merges.push(locale)
        merge(locale, message)
      }
    })
    const merges = () => page.evaluate(() => window.__merges.splice(0).sort())
    const setLocale = async (locale: string) => {
      await page.evaluate(locale => window.useNuxtApp().$i18n.setLocale(locale), locale)
      return await merges()
    }

    // `en` is the fallback locale and was merged while hydrating
    expect(await setLocale('fr')).toEqual(['fr'])
    expect(await setLocale('en')).toEqual([])
    expect(await setLocale('fr')).toEqual([])

    // locale files exporting a function can return other messages on every load
    expect(await setLocale('en-GB')).toEqual(['en-GB'])
    expect(await setLocale('en')).toEqual([])
    expect(await setLocale('en-GB')).toEqual(['en-GB'])

    // messages written by the app are replaced by those in the files, as before
    await page.evaluate(() => window.useNuxtApp().$i18n.mergeLocaleMessage('fr', { home: 'from the app' }))
    expect(await merges()).toEqual(['fr'])
    expect(await setLocale('fr')).toEqual(['fr'])
    expect(await page.evaluate(() => window.useNuxtApp().$i18n.t('home'))).toEqual('Accueil')

    await page.evaluate(() => window.useNuxtApp().$i18n.loadLocaleMessages('fr'))
    expect(await merges()).toEqual(['en', 'fr'])
  })
})
