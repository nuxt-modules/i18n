import { test, expect, describe } from 'vitest'
import { fileURLToPath } from 'node:url'
import { setup, $fetch, undiciRequest } from '../utils'
import { getDom } from '../helper'

await setup({
  rootDir: fileURLToPath(new URL(`../fixtures/different_domains`, import.meta.url)),
  // overrides
  nuxtConfig: {
    hooks: {
      'pages:routerOptions': ({ files }) => {
        files.push({ path: fileURLToPath(new URL(`../fixtures/different_domains/routes-option.ts`, import.meta.url)) })
      }
    },
    i18n: {
      baseUrl: 'http://localhost:3000',
      locales: [
        {
          code: 'en',
          language: 'en',
          name: 'English',
          domain: 'nuxt-app.localhost',
          domainDefault: true
        },
        {
          code: 'no',
          language: 'no-NO',
          name: 'Norwegian',
          domain: 'nuxt-app.localhost'
        },
        {
          code: 'fr',
          language: 'fr-FR',
          name: 'Français',
          domain: 'fr.nuxt-app.localhost',
          domainDefault: true
        },
        {
          code: 'ja',
          language: 'jp-JA',
          name: 'Japan',
          domain: 'ja.nuxt-app.localhost',
          domainDefault: true
        }
      ],
      strategy: 'prefix_except_default',
      detectBrowserLanguage: {
        useCookie: true
      }
    }
  }
})

describe('detection locale with host on server', () => {
  test.each([
    ['/', 'en', 'nuxt-app.localhost', 'Homepage'],
    ['/no', 'no', 'nuxt-app.localhost', 'Hjemmeside'],
    ['/', 'fr', 'fr.nuxt-app.localhost', 'Accueil']
  ])('%s host', async (path, locale, host, header) => {
    const res = await undiciRequest(path, {
      headers: {
        Host: host
      }
    })
    const dom = await getDom(await res.body.text())

    expect(await dom.locator('#lang-switcher-current-locale code').textContent()).toEqual(locale)
    expect(await dom.locator('#home-header').textContent()).toEqual(header)
  })
})

test('detection locale with x-forwarded-host on server', async () => {
  const html = await $fetch('/', {
    headers: {
      'X-Forwarded-Host': 'fr.nuxt-app.localhost'
    }
  })
  const dom = await getDom(html)

  expect(await dom.locator('#lang-switcher-current-locale code').textContent()).toEqual('fr')
  expect(await dom.locator('#home-header').textContent()).toEqual('Accueil')
})

test('cookie locale is applied for locales on the current host', async () => {
  const res = await undiciRequest('/', {
    headers: { Host: 'nuxt-app.localhost', Cookie: 'i18n_redirected=no' }
  })

  expect(res.statusCode).toBe(302)
  expect(res.headers.location).toEqual('http://nuxt-app.localhost/no')
})

test('a detected locale served on another domain redirects there in one hop', async () => {
  const res = await undiciRequest('/', {
    headers: { 'Host': 'nuxt-app.localhost', 'Accept-Language': 'fr' }
  })

  expect(res.statusCode).toBe(302)
  // `fr` is the default of its own domain, the path is shaped for that domain
  expect(res.headers.location).toEqual('http://fr.nuxt-app.localhost')
})

test('an arrival from a configured domain is an explicit choice and stays', async () => {
  const res = await undiciRequest('/', {
    headers: { 'Host': 'nuxt-app.localhost', 'Accept-Language': 'fr', 'Referer': 'http://fr.nuxt-app.localhost/' }
  })

  expect(res.statusCode).toBe(200)
})

test('a cookie locale is not followed off-host without a `cookieDomain` spanning the domains', async () => {
  const res = await undiciRequest('/', {
    headers: { Host: 'nuxt-app.localhost', Cookie: 'i18n_redirected=fr' }
  })

  expect(res.statusCode).toBe(200)
})

test('pass `<NuxtLink> to props', async () => {
  const res = await undiciRequest('/', {
    headers: {
      Host: 'fr.nuxt-app.localhost'
    }
  })
  const dom = await getDom(await res.body.text())
  expect(await dom.locator('#switch-locale-path-usages .switch-to-en a').getAttribute('href')).toEqual(
    `http://nuxt-app.localhost`
  )
  expect(await dom.locator('#switch-locale-path-usages .switch-to-no a').getAttribute('href')).toEqual(
    `http://nuxt-app.localhost/no`
  )
  // `fr` is served on the current host and links relative
  expect(await dom.locator('#switch-locale-path-usages .switch-to-fr a').getAttribute('href')).toEqual('/')
})

test('`x-default` annotates the cluster, so every domain agrees on it', async () => {
  const hrefs: string[] = []
  for (const host of ['nuxt-app.localhost', 'fr.nuxt-app.localhost', 'ja.nuxt-app.localhost']) {
    const res = await undiciRequest('/', { headers: { Host: host } })
    const dom = await getDom(await res.body.text())
    hrefs.push((await dom.locator('link[hreflang="x-default"]')?.getAttribute('href')) as string)
  }

  expect(new Set(hrefs).size).toBe(1)
  expect(hrefs[0]).toBeTruthy()
})

test('(#4194) a `routes` router option is wrapped instead of replacing the host route table', async () => {
  const headers = { Host: 'fr.nuxt-app.localhost' }

  expect((await undiciRequest('/about', { headers })).statusCode).toBe(200)
  expect((await undiciRequest('/fr/about', { headers })).statusCode).toBe(404)
  // the option makes the route case sensitive
  expect((await undiciRequest('/ABOUT', { headers })).statusCode).toBe(404)
})
