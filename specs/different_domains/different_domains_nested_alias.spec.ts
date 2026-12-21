import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { setup, undiciRequest } from '../utils'

await setup({
  rootDir: fileURLToPath(new URL('../fixtures/different_domains/nested-alias', import.meta.url)),
})

test.each([
  ['en', '/'],
  ['en', '/products'],
  ['en', '/products/music'],
  ['fr', '/'],
  ['fr', '/produits'],
  ['fr', '/produits/music'],
])('%s host renders the nested page at %s', async (locale, path) => {
  const response = await undiciRequest(path, { headers: { Host: `${locale}.nuxt-app.localhost` } })
  const html = await response.body.text()
  expect(response.statusCode).toBe(200)
  expect(html).toContain('data-parent="products"')
  expect(html).toContain(`<p>products-category___${locale}</p>`)
})

test.each(['en', 'fr'])('%s host does not serve the root alias with its own prefix', async (locale) => {
  const response = await undiciRequest(`/${locale}/`, { headers: { Host: `${locale}.nuxt-app.localhost` } })
  await response.body.dump()
  expect(response.statusCode).toBe(404)
})
