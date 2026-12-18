import { expect, test, vi } from 'vitest'

const cached = vi.hoisted(() => vi.fn())

vi.mock('nitro', () => ({ definePlugin: vi.fn() }))
vi.mock('nitro/cache', () => ({ defineCachedHandler: () => cached }))
vi.mock('nitro/storage', () => ({ useStorage: vi.fn() }))
vi.mock('nuxt/server', () => ({}))
vi.mock('../src/runtime/server/intlify', () => ({ defineI18nMiddleware: vi.fn() }))

const { defineCachedHandler } = await import('../src/runtime/server/runtime/nitro3')

// #4261 - a cache miss is shared with later requests, so it has to outlive the client of the request that made it
test('a cached handler registers its response with `waitUntil`', async () => {
  const handler = defineCachedHandler(() => ({}), {} as never)
  const waitUntil = vi.fn()
  const event = { waitUntil } as never

  cached.mockResolvedValueOnce('response')
  await expect(handler(event)).resolves.toBe('response')
  await expect(waitUntil.mock.calls[0]![0]).resolves.toBe('response')

  cached.mockRejectedValueOnce(new Error('failed'))
  await expect(handler(event)).rejects.toThrow('failed')
  await expect(waitUntil.mock.calls[1]![0]).resolves.toBeUndefined()
})
