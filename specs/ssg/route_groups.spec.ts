import { test, expect, describe } from 'vitest'
import { fileURLToPath } from 'node:url'
import { $fetch, setup, url } from '../utils'
import { renderPage } from '../helper'

await setup({
  rootDir: fileURLToPath(new URL(`../fixtures/basic`, import.meta.url)),
  browser: true,
  // exercises `nuxt generate` — the original bug caused prerender to fail
  prerender: true,
  // overrides
  nuxtConfig: {
    i18n: {
      skipSettingLocaleOnNavigate: true,
      detectBrowserLanguage: {
        redirectOn: 'no prefix'
      }
    }
  }
})

describe('#3929 - route groups with `detectBrowserLanguage.redirectOn: "no prefix"` during prerender', () => {
  test('prerenders pages inside a route group', async () => {
    const html = await $fetch('/foo')
    expect(html).toContain('Foo (group)')
  })

  test('prerenders pages inside nested route groups', async () => {
    const html = await $fetch('/bar')
    expect(html).toContain('Bar (group/nested)')
  })

  test('prerenders localized pages inside route groups', async () => {
    const fooFr = await $fetch('/fr/foo')
    expect(fooFr).toContain('Foo (group)')

    const barFr = await $fetch('/fr/bar')
    expect(barFr).toContain('Bar (group/nested)')
  })
})

test('redirect to the stored locale keeps the query string and hash', async () => {
  const { page } = await renderPage('/fr')
  const ctx = page.context()
  expect(await ctx.cookies()).toMatchObject([{ name: 'i18n_redirected', value: 'fr' }])

  await page.goto(url('/?foo=bar#baz'))
  await page.waitForURL(url('/fr?foo=bar#baz'))
  await expect.poll(() => page.locator('#lang-switcher-current-locale code').innerText()).toEqual('fr')
  expect(await ctx.cookies()).toMatchObject([{ name: 'i18n_redirected', value: 'fr' }])
})

test('the initial locale is not left pending with a query string and `skipSettingLocaleOnNavigate`', async () => {
  const { page } = await renderPage('/fr?foo=bar')
  await page.waitForLoadState('networkidle')

  const pending = await page.evaluate(() => Promise.race([
    window.useNuxtApp!().$i18n.waitForPendingLocaleChange().then(() => false),
    new Promise(resolve => setTimeout(() => resolve(true), 500)),
  ]))
  expect(pending).toBe(false)
})
