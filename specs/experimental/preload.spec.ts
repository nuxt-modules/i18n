import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'

import { renderPage } from '../helper'
import { $fetch, setup, url } from '../utils'

await setup({
  rootDir: fileURLToPath(new URL(`../fixtures/lazy`, import.meta.url)),
  browser: true,
  nuxtConfig: {
    nitro: {
      prerender: { routes: ['/about', '/nl/about', '/preload-empty'] }
    },
    i18n: {
      experimental: { preload: true },
      locales: [
        // holds message functions
        { code: 'de', language: 'de-DE', file: 'lazy-locale-de.ts', name: 'Deutsch' },
        { code: 'nl', language: 'nl-NL', file: { path: 'lazy-locale-unstable.ts', cache: false }, name: 'Nederlands' }
      ]
    }
  }
})

const payloadOf = (html: string) => /id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1]
const messageRequests = (requests: string[]) => requests.filter(x => x.endsWith('/messages.json'))

describe('experimental.preload', () => {
  test.each([['/', 'Homepage', 'Deeply nested'], ['/about', 'About us', 'Welcome!']])('%s only embeds the messages it can use', async (path, used, unused) => {
    const payload = payloadOf(await $fetch(path))
    expect(payload).toContain(used)
    expect(payload).not.toContain(unused)
    expect(payload).not.toContain('Accueil')
  })

  test.each([
    ['/preload', 'About us', 'Posts'],
    // the `nested` messages only exist in the fallback locale
    ['/fr/preload', 'À propos', 'Articles']
  ])('%s shows its messages without requesting these', async (path, about, posts) => {
    const { page, requests, consoleLogs } = await renderPage(path)
    const text = (id: string) => page.locator(id).innerText()

    expect(await text('#component-key')).toEqual('Component slot')
    expect(await text('#directive-key')).toEqual('Directive')
    expect(await text('#linked-key')).toEqual('Linked target')
    expect(await text('#array-key')).toEqual('First item')
    expect(await text('#link-home')).toEqual(about)

    await page.click('#show-known')
    expect(await text('#literal')).toEqual(posts)
    expect(await text('#label')).toEqual('Label')
    expect(await text('#state')).toEqual('Closed')
    expect(await text('#registered')).toEqual('Grouped')
    // a key without a message is not worth a request
    expect(await text('#absent')).toEqual('nested.absent')

    expect(messageRequests(requests)).toEqual([])
    expect(consoleLogs.filter(x => x.type === 'error')).toEqual([])
  })

  test.each([['/about', '#about-header', 'About us'], ['/about?foo=bar', '#about-header', 'About us'], ['/preload-empty', '#empty', 'No messages']])('prerendered %s does not request messages', async (path, selector, text) => {
    const { page, requests } = await renderPage(path)
    expect(await page.locator(selector).innerText()).toEqual(text)
    await page.waitForLoadState('networkidle')
    expect(messageRequests(requests)).toEqual([])
  })

  test('loads the complete messages when looking up a key the build did not find', async () => {
    const { page, requests } = await renderPage('/preload')
    await page.click('#show-runtime')

    await expect.poll(() => page.locator('#runtime').innerText()).toEqual('Runtime')
    expect(messageRequests(requests)).toHaveLength(1)
  })

  test('loads the complete messages before the middleware of the first navigation', async () => {
    const { page, requests } = await renderPage('/fr/preload')
    await page.locator('#link-guarded').click()
    await expect.poll(() => page.locator('#guarded').innerText()).toEqual('Guarded')

    await page.locator('#link-home').clickNavigate()
    await expect.poll(() => page.locator('#home-header').innerText()).toEqual('Accueil')
    expect(messageRequests(requests)).toEqual([expect.stringContaining('/fr/messages.json')])
  })

  test('tries again on the next navigation when the complete messages failed to load', async () => {
    const { page } = await renderPage('/fr/preload')
    await page.route('**/fr/messages.json', route => route.abort())
    await page.locator('#link-home').clickNavigate()
    expect(await page.locator('#home-header').innerText()).not.toEqual('Accueil')

    await page.unroute('**/fr/messages.json')
    await page.locator('#link-about').clickNavigate()
    await expect.poll(() => page.locator('#about-header').innerText()).toEqual('À propos')
  })

  describe('requests the messages when these cannot be embedded', () => {
    test.each([
      ['message functions', '/de', '#home-header', 'Startseite', '/en/messages.json'],
      ['read without a key', '/preload-raw', '#raw-message', 'Homepage', '/en/messages.json'],
      ['a dynamic locale when prerendered', '/nl/about', '#about-header', 'Unstable about', '/nl/messages.json']
    ])('%s', async (_, path, selector, text, request) => {
      const { page, requests, pageErrors } = await renderPage(path)
      await expect.poll(() => page.locator(selector).innerText()).toEqual(text)
      expect(messageRequests(requests)).toEqual([expect.stringContaining(request)])
      expect(pageErrors).toEqual([])
    })

    test.each([
      ['failed to load on the server', '/nl/preload', '/nl/preload', 'Unstable about', '/nl/messages.json'],
      // what a cache does when it serves the page of one locale to a visitor of another
      ['of a locale other than the server rendered', '/preload', '/fr/preload', 'À propos', '/fr/messages.json']
    ])('%s', async (_, rendered, visited, text, request) => {
      await $fetch('/api/fail-locale?fail=true')
      const html = (await $fetch(rendered) as string).replace(JSON.stringify(rendered).replaceAll('/', '\\u002F'), JSON.stringify(visited).replaceAll('/', '\\u002F'))
      await $fetch('/api/fail-locale?fail=false')

      const { page, requests } = await renderPage('')
      await page.route(url(visited), route => route.fulfill({ contentType: 'text/html', body: html }))
      await page.goto(url(visited))
      await expect.poll(() => page.locator('#link-home').innerText()).toEqual(text)
      expect(messageRequests(requests)).toEqual([expect.stringContaining(request)])
    })
  })
})
