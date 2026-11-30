import { test, expect, describe } from 'vitest'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { setup, $fetch, fetch } from '../utils'

describe('lazy loading (dev mode + app directory)', async () => {
  await setup({
    rootDir: fileURLToPath(new URL(`../fixtures/lazy`, import.meta.url)),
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

  test('(#2999) files configured with an absolute path are loaded', async () => {
    expect(await $fetch('/en-GB')).toContain('Outside langDir')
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

    const bundle = fileURLToPath(new URL('../fixtures/lazy/.nuxt/dev/index.mjs', import.meta.url))
    expect(readFileSync(bundle, 'utf8')).not.toContain('Accueil')
  })
})
