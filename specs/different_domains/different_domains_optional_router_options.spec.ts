import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { getDom } from '../helper'
import { setup, undiciRequest } from '../utils'

const fixture = new URL('../fixtures/different_domains/router-options/', import.meta.url)
await setup({
  rootDir: fileURLToPath(fixture),
  nuxtConfig: {
    hooks: {
      'pages:routerOptions'({ files }) {
        files.push({ path: fileURLToPath(new URL('optional-router.options.ts', fixture)), optional: true })
      },
    },
  },
})

test('the optional module supplies the domain route and the app supplies the active link class', async () => {
  const response = await undiciRequest('/optional-blog', { headers: { Host: 'fr.nuxt-app.localhost' } })
  const html = await response.body.text()
  expect(response.statusCode).toBe(200)
  const dom = await getDom(html)
  const link = dom.locator('#current-link')
  expect(await link.getAttribute('href')).toBe('/optional-blog')
  expect((await link.getAttribute('class'))?.split(' ')).toContain('app-active')
})
