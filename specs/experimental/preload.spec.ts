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
      // enables `stripMessagesPayload`
      experimental: { preload: true },
      // `de` holds message functions, which `devalue` cannot carry
      locales: [
        { code: 'de', language: 'de-DE', file: 'lazy-locale-de.ts', name: 'Deutsch' },
        { code: 'nl', language: 'nl-NL', file: { path: 'lazy-locale-unstable.ts', cache: false }, name: 'Nederlands' }
      ]
    }
  }
})

const payloadOf = (html: string) => /data-nuxt-i18n="[^"]*"[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1]
const messageRequests = (requests: string[]) => requests.filter(x => x.endsWith('/messages.json'))

describe('experimental.preload', () => {
  test('attaches the messages used by the page during SSR', async () => {
    const payload = payloadOf(await $fetch('/'))
    expect(payload).toContain('Homepage')
    expect(payload).not.toContain('Deeply nested')
    expect(payload).not.toContain('Accueil')
  })

  test('(#3880) a locale holding message functions does not cost the others their payload', async () => {
    // serializing `de` used to throw and drop the whole script, not just that locale - it is left
    // out deliberately instead, since the client loads it from its own chunk
    const payload = payloadOf(await $fetch('/de'))
    expect(payload).toContain('This is the danger')
    expect(payload).not.toContain('Startseite')
  })

  test('the locale behind message functions still renders', async () => {
    expect(await $fetch('/de')).toContain('Startseite')
  })

  test.each([
    ['/preload', 'About us'],
    // the `nested` messages only exist in the fallback locale
    ['/fr/preload', 'À propos'],
    ['/de/preload', 'Über uns']
  ])('%s hydrates from the payload without requesting messages', async (path, about) => {
    const { page, requests, consoleLogs, pageErrors } = await renderPage(path)

    expect(await page.locator('#component-key').innerText()).toEqual('Component slot')
    expect(await page.locator('#directive-key').innerText()).toEqual('Directive')
    expect(await page.locator('#linked-key').innerText()).toEqual('Linked target')
    expect(await page.locator('#array-key').innerText()).toEqual('First item')
    expect(await page.locator('#link-home').innerText()).toEqual(about)

    // locales behind runtime loaders are only loaded on the pages using these
    expect(requests.some(x => x.endsWith('lazy-locale-de.js'))).toEqual(path === '/de/preload')

    await page.click('#show-registered')
    expect(await page.locator('#registered-key').innerText()).toEqual('Registered link')
    expect(await page.locator('#registered-group-key').innerText()).toEqual('Grouped link')
    // a server rendered count which differs would be logged as a hydration mismatch
    expect(await page.locator('#handled').innerText()).toEqual('0')

    expect(messageRequests(requests)).toEqual([])
    expect(consoleLogs.filter(x => x.type === 'error')).toEqual([])
    expect(pageErrors).toEqual([])
  })

  test('includes the messages a page can show later', async () => {
    const { page, requests } = await renderPage('/preload-reach')
    await page.click('#show-known')

    expect(await page.locator('#literal').innerText()).toEqual('Posts')
    expect(await page.locator('#state').innerText()).toEqual('Closed')
    expect(await page.locator('#label').innerText()).toEqual('Label')
    // a key without a message is not worth a request
    expect(await page.locator('#absent').innerText()).toEqual('nested.absent')
    expect(messageRequests(requests)).toEqual([])
  })

  test('loads the complete messages when looking up a key the build did not find', async () => {
    const { page, requests } = await renderPage('/preload-reach')
    // not a fallback of the current locale
    await page.evaluate(() => window.useNuxtApp!().$i18n.mergeLocaleMessage('fr', { nested: { runtime: 'French' } }))
    await page.click('#show-runtime')

    await expect.poll(() => page.locator('#runtime').innerText()).toEqual('Runtime')
    expect(messageRequests(requests)).toHaveLength(1)
  })

  test('retries when looking up another key after the complete messages failed to load', async () => {
    const { page } = await renderPage('/preload-reach')
    await page.route('**/en/messages.json', route => route.abort())
    const failed = page.waitForEvent('console', x => x.text().includes('Failed to load messages'))
    await page.click('#show-runtime')
    await failed
    expect(await page.locator('#runtime').innerText()).toEqual('nested.runtime')

    await page.unroute('**/en/messages.json')
    await page.click('#show-deep')
    await expect.poll(() => page.locator('#deep').innerText()).toEqual('Deeply nested')
    await page.click('#show-runtime')
    expect(await page.locator('#runtime').innerText()).toEqual('Runtime')
  })

  test('loads the complete messages on the first navigation', async () => {
    const { page, requests } = await renderPage('/fr/preload')
    expect(messageRequests(requests)).toEqual([])

    await page.locator('#link-home').clickNavigate()

    await expect.poll(() => page.locator('#home-header').innerText()).toEqual('Accueil')
    expect(messageRequests(requests)).toEqual([expect.stringContaining('/fr/messages.json')])
  })

  test('retries messages which failed to load on the first navigation', async () => {
    const { page } = await renderPage('')
    const chunk = '**/_nuxt/lazy-locale-de.js'
    await page.route(chunk, route => route.abort())
    await page.goto(url('/de/preload'))
    await page.waitForFunction(() => window.useNuxtApp?.().isHydrating === false)
    expect(await page.locator('#link-home').innerText()).not.toEqual('Über uns')

    await page.unroute(chunk)
    await page.locator('#link-home').clickNavigate()

    await expect.poll(() => page.locator('#home-header').innerText()).toEqual('Startseite')
  })

  test.each([
    ['/fr/preload', '**/fr/messages.json', 'Accueil', 'À propos'],
    // only one locale of the fallback chain fails
    ['/de/preload', '**/_nuxt/lazy-locale-de.js', 'Startseite', 'Über uns']
  ])('%s retries messages on every navigation until they are loaded', async (path, failing, home, about) => {
    const { page, requests } = await renderPage('')
    await page.route(failing, route => route.abort())
    await page.goto(url(path))
    await page.waitForFunction(() => window.useNuxtApp?.().isHydrating === false)
    await page.locator('#link-home').clickNavigate()
    await page.locator('#home-header').waitFor()
    expect(await page.locator('#home-header').innerText()).not.toEqual(home)

    await page.unroute(failing)
    await page.locator('#link-about').clickNavigate()
    await expect.poll(() => page.locator('#about-header').innerText()).toEqual(about)

    const loaded = messageRequests(requests).length
    await page.locator('#link-home').clickNavigate()
    await expect.poll(() => page.locator('#home-header').innerText()).toEqual(home)
    expect(messageRequests(requests)).toHaveLength(loaded)
  })

  test('loads the complete messages before the middleware of the first navigation', async () => {
    const { page, requests } = await renderPage('/preload')
    await page.locator('#link-guarded').click()

    await expect.poll(() => page.locator('#guarded').innerText()).toEqual('Guarded')
    expect(messageRequests(requests)).toHaveLength(1)
  })

  test('loads the complete messages when the client shows an error', async () => {
    const { page, requests } = await renderPage('/preload')
    await page.evaluate(() => window.useNuxtApp?.().hooks.callHook('app:error', new Error('client error')))

    expect(messageRequests(requests)).toHaveLength(1)
  })

  test('keeps global messages linked by local messages during concurrent requests', async () => {
    const local = $fetch('/preload-local')
    await new Promise(resolve => setTimeout(resolve, 100))
    const [html] = await Promise.all([local, $fetch('/preload')])

    expect(html).toContain('Local Deeply nested')
    expect(payloadOf(html as string)).toContain('"Deeply nested"')
  })

  describe('prerendered pages', () => {
    test('attaches the messages used by the page', async () => {
      const payload = payloadOf(await $fetch('/about'))
      expect(payload).toContain('About us')
      expect(payload).not.toContain('Welcome!')
    })

    test.each([
      ['/about', '#about-header', 'About us'],
      ['/preload-empty', '#empty', 'No messages']
    ])('%s hydrates from the payload without requesting messages', async (path, selector, text) => {
      const { page, requests, consoleLogs } = await renderPage(path)
      expect(await page.locator(selector).innerText()).toEqual(text)
      expect(messageRequests(requests)).toEqual([])
      expect(consoleLogs.filter(x => x.type === 'error')).toEqual([])
    })

    test('requests the messages of a dynamic locale, the payload holds those of the build', async () => {
      const { page, requests } = await renderPage('/nl/about')
      expect(await page.locator('#about-header').innerText()).toEqual('Unstable about')
      expect(messageRequests(requests)).toEqual([expect.stringContaining('/nl/messages.json')])
    })
  })

  describe('requests messages during hydration when the payload can be incomplete', () => {
    test('messages read without a key', async () => {
      const { page, requests, pageErrors } = await renderPage('/preload-raw')
      expect(await page.locator('#raw-message').innerText()).toEqual('Homepage')
      expect(messageRequests(requests)).toHaveLength(1)
      expect(pageErrors).toEqual([])
    })

    test('a page recovering from a server error', async () => {
      const { page } = await renderPage('/preload-error')
      await page.evaluate(() => {
        window.useNuxtApp!().payload.error = undefined
      })
      await page.locator('#recovered').waitFor()
      expect(await page.locator('#recovered').innerText()).toEqual('Recovered')
    })

    test('messages which failed to load on the server', async () => {
      await $fetch('/api/fail-locale?fail=true')
      const html = await $fetch('/nl/preload') as string
      await $fetch('/api/fail-locale?fail=false')

      const { page, requests } = await renderPage('')
      await page.route(url('/nl/preload'), route => route.fulfill({ contentType: 'text/html', body: html }))
      await page.goto(url('/nl/preload'))

      await expect.poll(() => page.locator('#link-home').innerText()).toEqual('Unstable about')
      expect(messageRequests(requests)).toEqual([expect.stringContaining('/nl/messages.json')])
    })
  })

  test('loads the messages of a locale other than the server rendered', async () => {
    const { page, requests } = await renderPage('')
    // what a cache does when it serves the page of one locale to a visitor of another, nuxt navigates
    // to the path in its payload
    const html = (await $fetch('/preload')).replace('"\\u002Fpreload"', '"\\u002Ffr\\u002Fpreload"')
    await page.route(url('/fr/preload'), route => route.fulfill({ contentType: 'text/html', body: html }))
    await page.goto(url('/fr/preload'))

    await expect.poll(() => page.locator('#link-home').innerText()).toEqual('À propos')
    expect(messageRequests(requests)).toEqual([expect.stringContaining('/fr/messages.json')])
  })
})
