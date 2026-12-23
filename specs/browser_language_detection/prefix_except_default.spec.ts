import { test, expect, describe, beforeEach } from 'vitest'
import { fileURLToPath } from 'node:url'
import { fetch, setup, url } from '../utils'
import { renderPage, setServerRuntimeConfig, startServerWithRuntimeConfig } from '../helper'

await setup({
  rootDir: fileURLToPath(new URL(`../fixtures/basic`, import.meta.url)),
  browser: true,
  // overrides
  nuxtConfig: {
    i18n: {
      strategy: 'prefix_except_default',
      detectBrowserLanguage: {
        useCookie: true,
        redirectOn: 'root',
        alwaysRedirect: true
      }
    }
  }
})

describe('`detectBrowserLanguage` using strategy `prefix_except_default`', async () => {
  test('(#2262) redirect using browser cookie with `alwaysRedirect: true`', async () => {
    await setServerRuntimeConfig({
      public: {
        i18n: {
          detectBrowserLanguage: {
            useCookie: true,
            redirectOn: 'root',
            alwaysRedirect: true
          }
        }
      }
    })
    const { page } = await renderPage('/', { locale: 'en' })
    const ctx = page.context()

    await expect.poll(() => page.locator('#lang-switcher-current-locale code').innerText()).toEqual('en')
    expect(await ctx.cookies()).toMatchObject([{ name: 'i18n_redirected', value: 'en' }])

    // change to `fr`
    await page.locator('#nuxt-locale-link-fr').clickNavigate()
    await expect.poll(() => page.locator('#lang-switcher-current-locale code').innerText()).toEqual('fr')
    expect(await ctx.cookies()).toMatchObject([{ name: 'i18n_redirected', value: 'fr' }])

    // direct access to root `/`
    await page.goto(url('/'))
    await page.waitForURL(url('/fr'))
    await expect.poll(() => page.locator('#lang-switcher-current-locale code').innerText()).toEqual('fr')

    // change to `en`
    await page.locator('#nuxt-locale-link-en').clickNavigate()
    await expect.poll(() => page.locator('#lang-switcher-current-locale code').innerText()).toEqual('en')
    expect(await ctx.cookies()).toMatchObject([{ name: 'i18n_redirected', value: 'en' }])
  })

  describe('(#2255) detect browser language and redirect on root', async () => {
    beforeEach(async () => {
      await setServerRuntimeConfig({
        public: {
          i18n: {
            detectBrowserLanguage: {
              useCookie: true,
              redirectOn: 'root'
            }
          }
        }
      })
    })

    test('redirect using browser language locale', async () => {
      const { page } = await renderPage('/', { locale: 'fr' })

      await expect.poll(() => page.locator('#lang-switcher-current-locale code').innerText()).toEqual('fr')
    })

    test('redirect using `Accept-Language` header', async () => {
      const { page } = await renderPage('/', { extraHTTPHeaders: { 'Accept-Language': 'fr' } })

      await expect.poll(() => page.locator('#lang-switcher-current-locale code').innerText()).toEqual('fr')
    })

    test('should keep query params when redirecting', async () => {
      const { url: url1 } = await fetch('/?foo=bar')
      expect(url1).toBe(url('/?foo=bar'))

      const { url: url2 } = await fetch('/?foo=bar', { headers: { 'Accept-Language': 'fr' } })
      expect(url2).toBe(url('/fr?foo=bar'))
    })
  })

  test("(#2821) `useCookie: 'manual'` reads the cookie and only writes it through `setLocaleCookie()`", async () => {
    await startServerWithRuntimeConfig({
      public: { i18n: { detectBrowserLanguage: { useCookie: 'manual', redirectOn: 'root' } } },
    })

    const detected = await fetch('/', { headers: { 'Accept-Language': 'fr' }, redirect: 'manual' })
    expect(detected.headers.get('location')).toBe('/fr')
    expect(detected.headers.get('set-cookie')).toBeNull()

    const stored = await fetch('/', { headers: { cookie: 'i18n_redirected=fr' }, redirect: 'manual' })
    expect(stored.headers.get('location')).toBe('/fr')

    const { page } = await renderPage('/', { locale: 'fr' })
    const ctx = page.context()
    await page.waitForURL(url('/fr'))

    await page.locator('#nuxt-locale-link-en').clickNavigate()
    await expect.poll(() => page.locator('#lang-switcher-current-locale code').innerText()).toEqual('en')
    expect(await ctx.cookies()).toEqual([])

    await page.evaluate(() => window.useNuxtApp().$i18n.setLocaleCookie('en'))
    await expect.poll(() => ctx.cookies()).toMatchObject([{ name: 'i18n_redirected', value: 'en' }])
  })

  test('`cookieCrossOrigin` applies to the cookie written with a redirect', async () => {
    await startServerWithRuntimeConfig({
      public: { i18n: { detectBrowserLanguage: { useCookie: true, redirectOn: 'root', cookieCrossOrigin: true } } },
    })

    const detected = await fetch('/', { headers: { 'Accept-Language': 'fr' }, redirect: 'manual' })
    expect(detected.headers.get('location')).toBe('/fr')
    expect(detected.headers.get('set-cookie')).toMatch(/^i18n_redirected=fr;.*; Secure; SameSite=None$/)
  })

  test('a redirect to the root path has a location', async () => {
    await startServerWithRuntimeConfig({
      public: { i18n: { detectBrowserLanguage: { useCookie: true, redirectOn: 'all' } } },
    })

    const root = await fetch('/fr', { headers: { cookie: 'i18n_redirected=en' }, redirect: 'manual' })
    expect(root.status).toBe(302)
    expect(root.headers.get('location')).toBe('/')

    const query = await fetch('/fr?foo=bar', { headers: { cookie: 'i18n_redirected=en' }, redirect: 'manual' })
    expect(query.headers.get('location')).toBe('/?foo=bar')
  })

  test('(#1888) `v-html` messages render the detected locale before and after hydration', async () => {
    const { page } = await renderPage('/', { locale: 'fr' })
    await page.waitForURL(url('/fr'))

    await expect.poll(() => page.locator('#html-message').innerText()).toEqual('Exemple de traduction')
    await expect.poll(() => page.locator('#html-message-mounted').innerText()).toEqual('Exemple de traduction')

    // change to `en` locale
    await page.locator('#set-locale-link-en').clickNavigate()
    await page.waitForURL(url('/'))

    await expect.poll(() => page.locator('#html-message').innerText()).toEqual('Translation example')
    await expect.poll(() => page.locator('#html-message-mounted').innerText()).toEqual('Translation example')
  })
})
