import { test, expect, describe } from 'vitest'
import { fileURLToPath } from 'node:url'
import { setup, url } from '../utils'
import {
  getLocalesMessageKeyCount,
  renderPage,
  waitForLocaleFileNetwork,
  waitForLocaleNetwork,
  waitForLocaleSwitch
} from '../helper'
import { Page } from 'playwright-core'

describe('basic lazy loading', async () => {
  await setup({
    rootDir: fileURLToPath(new URL(`../fixtures/lazy`, import.meta.url)),
    browser: true,
    prerender: true,
    nuxtConfig: {
      runtimeConfig: {
        public: {
          // disables fetching localized messages from server route
          noServer: true
        }
      }
    }
  })

  test('dynamic locale files are not cached', async () => {
    const { page } = await renderPage('/nl')

    // capture dynamicTime - simulates changing api response
    const dynamicTime = await page.locator('#dynamic-time').innerText()

    await page.click('#nuxt-locale-link-fr')
    await page.waitForURL(url('/fr'))
    await expect.poll(() => page.locator('#dynamic-time').innerText()).toEqual('Not dynamic')

    // dynamicTime depends on passage of some time
    await page.waitForTimeout(1)

    // dynamicTime does not match captured dynamicTime
    await page.click('#nuxt-locale-link-nl')
    await page.waitForURL(url('/nl'))
    await expect.poll(() => page.locator('#dynamic-time').innerText()).to.not.equal(dynamicTime)
  })

  test('locales are fetched on demand', async () => {
    const home = url('/')
    const { page } = await renderPage(home)

    // `en` present on initial load
    await expect.poll(() => getLocalesMessageKeyCount(page)).toEqual({ en: 8 })

    // `fr` messages are static, so they come from the prerendered endpoint instead of a chunk
    await Promise.all([waitForLocaleNetwork(page, 'fr', 'response'), page.click('#nuxt-locale-link-fr')])

    // `fr` locale has been fetched. Polled rather than read once: the network wait resolves when the
    // response arrives, the messages are only installed once the client has merged it
    await expect.poll(() => getLocalesMessageKeyCount(page)).toEqual({ en: 8, fr: 5 })

    // navigate and wait for locale file request
    await Promise.all([
      waitForLocaleFileNetwork(page, 'lazy-locale-module-nl.js', 'response'),
      page.click('#nuxt-locale-link-nl')
    ])

    // `nl` (module) locale has been fetched
    await expect.poll(() => getLocalesMessageKeyCount(page)).toEqual({ en: 8, fr: 5, nl: 3 })
  })

  test('messages are fetched once for a page opened with a query string', async () => {
    const { page, requests } = await renderPage('/fr?foo=bar')
    await page.waitForLoadState('networkidle')
    expect(requests.filter(x => x.endsWith('/fr/messages.json'))).toHaveLength(1)
  })

  test('can access to no prefix locale (en): /', async () => {
    const { page } = await renderPage('/')

    // `en` rendering
    await expect.poll(() => page.locator('#home-header').innerText()).toEqual('Homepage')
    await expect.poll(() => page.locator('title').innerText()).toEqual('Homepage')
    await expect.poll(() => page.locator('#link-about').innerText()).toEqual('About us')

    // lang switcher rendering
    await expect.poll(() => page.locator('#set-locale-link-fr').innerText()).toEqual('Français')

    // page path
    await expect.poll(async () => JSON.parse(await page.locator('#home-use-async-data').innerText())).toMatchObject({ aboutPath: '/about' })

    // current locale
    await expect.poll(() => page.locator('#lang-switcher-current-locale code').innerText()).toEqual('en')

    // html tag `lang` attribute with language code
    await expect.poll(() => page.getAttribute('html', 'lang')).toEqual('en-US')
  })

  test('can access to prefix locale: /fr', async () => {
    const { page } = await renderPage('/fr')

    // `fr` rendering
    await expect.poll(() => page.locator('#home-header').innerText()).toEqual('Accueil')
    await expect.poll(() => page.locator('title').innerText()).toEqual('Accueil')
    await expect.poll(() => page.locator('#link-about').innerText()).toEqual('À propos')

    // lang switcher rendering
    await expect.poll(() => page.locator('#set-locale-link-en').innerText()).toEqual('English')

    // page path
    await expect.poll(async () => JSON.parse(await page.locator('#home-use-async-data').innerText())).toMatchObject({ aboutPath: '/fr/about' })

    // current locale
    await expect.poll(() => page.locator('#lang-switcher-current-locale code').innerText()).toEqual('fr')

    // html tag `lang` attribute with language code
    await expect.poll(() => page.getAttribute('html', 'lang')).toEqual('fr-FR')
  })

  test('multiple lazy loading', async () => {
    const { page } = await renderPage('/en-GB')

    // `en` base rendering
    await expect.poll(() => page.locator('#home-header').innerText()).toEqual('Homepage')
    await expect.poll(() => page.locator('title').innerText()).toEqual('Homepage')
    await expect.poll(() => page.locator('#link-about').innerText()).toEqual('About us')

    await expect.poll(() => page.locator('#profile-js').innerText()).toEqual('Profile1')
    await expect.poll(() => page.locator('#profile-ts').innerText()).toEqual('Profile2')
  })

  test('files with cache disabled bypass caching', async () => {
    const { page, consoleLogs } = await renderPage('/')

    await Promise.all([waitForLocaleSwitch(page), page.click('#nuxt-locale-link-en-GB')])
    expect(consoleLogs.filter(x => x.text.includes('loading en-GB'))).toHaveLength(1)

    await Promise.all([waitForLocaleSwitch(page), page.click('#nuxt-locale-link-fr')])
    expect(consoleLogs.filter(x => x.text.includes('loading en-GB'))).toHaveLength(1)

    await Promise.all([waitForLocaleSwitch(page), page.click('#nuxt-locale-link-en-GB')])
    expect(consoleLogs.filter(x => x.text.includes('loading en-GB'))).toHaveLength(2)
  })

  test('manually loaded messages can be used in translations', async () => {
    const { page } = await renderPage('/manual-load')

    await expect.poll(() => page.locator('#welcome-english').innerText()).toEqual('Welcome!')
    await expect.poll(() => page.locator('#welcome-dutch').innerText()).toEqual('Welkom!')
  })
})
