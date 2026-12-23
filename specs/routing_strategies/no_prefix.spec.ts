import { describe, test, expect, beforeAll } from 'vitest'
import { fileURLToPath } from 'node:url'
import { setup, url } from '../utils'
import { renderPage, gotoPath, setServerRuntimeConfig, assetLocaleHead } from '../helper'

import type { Response } from 'playwright-core'

await setup({
  rootDir: fileURLToPath(new URL(`../fixtures/basic`, import.meta.url)),
  browser: true,
  // overrides
  nuxtConfig: {
    extends: [fileURLToPath(new URL(`../fixtures/layers/layer-locale-arabic`, import.meta.url))],
    i18n: {
      strategy: 'no_prefix',
      defaultLocale: 'en',
      defaultDirection: 'auto'
    }
  }
})

describe('strategy: no_prefix', async () => {
  beforeAll(async () => {
    await setServerRuntimeConfig(
      {
        public: {
          i18n: { detectBrowserLanguage: false }
        }
      },
      true
    )
  })

  test('cannot access with locale prefix: /ja', async () => {
    const home = url('/ja')
    const { page } = await renderPage(home)
    let res: Response | (Error & { status: () => number }) | null = null
    try {
      res = await page.goto(home)
    } catch (error: unknown) {
      res = error as Error & { status: () => number }
    }
    // 404
    expect(res!.status()).toBe(404) // eslint-disable-line @typescript-eslint/no-non-null-assertion
  })

  test('locale change with reactivity', async () => {
    const { page } = await renderPage('/')

    /**
     * default locale `en`
     */

    // `en` rendering
    await expect.poll(() => page.locator('#home-header').innerText()).toEqual('Homepage')
    await expect.poll(() => page.locator('#link-about').innerText()).toEqual('About us')

    // lang switcher rendering
    await expect.poll(() => page.locator('#nuxt-locale-link-fr').innerText()).toEqual('Français')
    await expect.poll(() => page.locator('#set-locale-link-fr').innerText()).toEqual('Français')

    // page path
    await expect.poll(async () => JSON.parse(await page.locator('#home-use-async-data').innerText())).toMatchObject({ aboutPath: '/about' })
    await expect.poll(() => page.getAttribute('#nuxt-locale-link-fr', 'href')).toEqual('/')

    // current locale
    await expect.poll(() => page.locator('#lang-switcher-current-locale code').innerText()).toEqual('en')

    /**
     * change locale to `fr`
     */

    // click `fr` lang switch link (`setLocale`)
    await page.locator('#set-locale-link-fr').click()
    await page.waitForURL(url('/'))
    await page.waitForTimeout(100)

    // `fr` rendering
    await expect.poll(() => page.locator('#home-header').innerText()).toEqual('Accueil')
    await expect.poll(() => page.locator('#link-about').innerText()).toEqual('À propos')

    // lang switcher rendering
    await expect.poll(() => page.locator('#nuxt-locale-link-en').innerText()).toEqual('English')
    await expect.poll(() => page.locator('#set-locale-link-en').innerText()).toEqual('English')

    // page path
    await expect.poll(async () => JSON.parse(await page.locator('#home-use-async-data').innerText())).toMatchObject({ aboutPath: '/about' })
    await expect.poll(() => page.getAttribute('#nuxt-locale-link-en', 'href')).toEqual('/')

    // current locale
    await expect.poll(() => page.locator('#lang-switcher-current-locale code').innerText()).toEqual('fr')
  })

  test('a switch after the first load is not the initial setup, and is skipped for the current locale', async () => {
    const { page } = await renderPage('/')
    await expect.poll(() => page.locator('#lang-switcher-current-locale code').innerText()).toEqual('en')

    const calls = await page.evaluate(async () => {
      // @ts-expect-error browser only
      const nuxtApp = useNuxtApp()
      const calls: string[] = []
      nuxtApp.hook('i18n:beforeLocaleSwitch', (data: { oldLocale: string; newLocale: string; initialSetup: boolean }) => {
        calls.push(`${data.oldLocale} ${data.newLocale} ${data.initialSetup}`)
      })
      await nuxtApp.$i18n.setLocale('fr')
      await nuxtApp.$i18n.setLocale('fr')
      return calls
    })

    expect(calls).toEqual(['en fr false'])
  })

  test('(#2493) should navigate from url with and without trailing slash', async () => {
    const { page } = await renderPage('/category/nested/')

    await page.locator('#return-home-link').click()
    await page.waitForURL(url('/'))

    await gotoPath(page, '/category/nested')

    await page.locator('#return-home-link').click()
    await page.waitForURL(url('/'))
  })

  test('(#2554) should not throw an error when using `setLocale` from plugin', async () => {
    const { page } = await renderPage('/')

    const res1 = await page.goto(url('/?pluginSetLocale=fr'))
    expect(res1?.ok()).toBeTruthy()
    await expect.poll(() => page.locator('#lang-switcher-current-locale code').innerText()).toEqual('fr')

    const res2 = await page.goto(url('/?pluginSetLocale=en'))
    expect(res2?.ok()).toBeTruthy()
    await expect.poll(() => page.locator('#lang-switcher-current-locale code').innerText()).toEqual('en')
  })

  test('(#3039) locale set server-side is not reset client-side', async () => {
    const { page } = await renderPage('/?serverSetLocale=fr')

    await expect.poll(() => page.locator('#lang-switcher-current-locale code').innerText()).toEqual('fr')
    await expect.poll(() => page.locator('#home-header').innerText()).toEqual('Accueil')
  })

  test('(#2473) should respect `detectBrowserLanguage`', async () => {
    await setServerRuntimeConfig({
      public: {
        i18n: {
          detectBrowserLanguage: {
            // fallback to defaultLocale
            fallbackLocale: 'en'
          }
        }
      }
    })
    const { page } = await renderPage('/', { locale: 'fr' })

    await expect.poll(() => page.locator('#home-header').innerText()).toEqual(`Accueil`)

    // change page
    await page.locator('#link-about').click()
    await page.waitForURL(url('/about'))
    await expect.poll(() => page.locator('#about-header').innerText()).toEqual(`À propos`)

    // one more change page
    await page.locator('#link-home').clickNavigate()
    await expect.poll(() => page.locator('#home-header').innerText()).toEqual(`Accueil`)
  })

  test('render with useHead', async () => {
    const { page } = await renderPage('/')

    // title tag
    await expect.poll(() => page.locator('title').innerText()).toMatch('Homepage')

    // html tag `lang` and `dir` attributes
    await expect.poll(() => page.getAttribute('html', 'lang')).toMatch('en')
    await expect.poll(() => page.getAttribute('html', 'dir')).toMatch('auto')

    // rendering link tag and meta tag in head tag
    await assetLocaleHead(page, '#home-use-locale-head')

    // click `ar` lang switch link
    await page.locator('#set-locale-link-ar').click()
    await page.waitForFunction(() => document.querySelector('title')?.textContent === 'Homepage (Arabic)')

    // title tag
    await expect.poll(() => page.locator('title').innerText()).toMatch('Homepage (Arabic)')

    // html tag `lang` and `dir` attributes
    await expect.poll(() => page.getAttribute('html', 'lang')).toMatch('ar')
    await expect.poll(() => page.getAttribute('html', 'dir')).toMatch('rtl')

    // rendering link tag and meta tag in head tag
    await assetLocaleHead(page, '#home-use-locale-head')
  })
})
