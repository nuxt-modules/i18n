import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { setup, undiciRequest } from '../utils'

await setup({
  rootDir: fileURLToPath(new URL('../fixtures/different_domains/router-options', import.meta.url)),
})

const headers = { Host: 'fr.nuxt-app.localhost' }

test.each([
  ['/blog', 'This is blog index page'],
  ['/elsewhere', '<p id="elsewhere">blog-elsewhere___fr</p>'],
])('renders %s under its unnamed parent on the host with static routes', async (path, content) => {
  const response = await undiciRequest(path, { headers })
  const html = await response.body.text()
  expect(response.statusCode).toBe(200)
  expect(html).toContain('data-parent="blog"')
  expect(html).toContain('app-active')
  expect(html).toContain(content)
})

test.each(['/Elsewhere', '/elsewhere/', '/fr/elsewhere'])('rejects %s using the customized matcher', async (path) => {
  const response = await undiciRequest(path, { headers })
  await response.body.dump()
  expect(response.statusCode).toBe(404)
})

test('keeps the nested article removed only from the French routes', async () => {
  const fr = await undiciRequest('/blog/article', { headers })
  await fr.body.dump()
  expect(fr.statusCode).toBe(404)
  const en = await undiciRequest('/blog/article', { headers: { Host: 'en.nuxt-app.localhost' } })
  expect(await en.body.text()).toContain('data-parent="blog"')
  expect(en.statusCode).toBe(200)
})
