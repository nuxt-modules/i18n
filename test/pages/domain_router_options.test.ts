import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RouteRecordRaw } from 'vue-router'
import domainOptions, { wrapDomainRoutes } from '../../src/runtime/router.options'

const { useNuxtApp, useRequestURL } = vi.hoisted(() => ({
  useNuxtApp: vi.fn(),
  useRequestURL: vi.fn(),
}))
vi.mock('#imports', () => ({ useNuxtApp, useRequestURL }))
vi.mock('#build/i18n-options.mjs', () => ({
  normalizedLocales: [{ code: 'fr', domains: ['fr.example.com'], defaultForDomains: ['fr.example.com'] }],
  localeCodes: ['en', 'fr'],
  localeLoaders: {},
}))

const routes: RouteRecordRaw[] = [{ path: '/fr/about', name: 'about___fr', component: {} }]
const custom: RouteRecordRaw[] = [{ path: '/fr/custom', name: 'custom___fr', component: {} }]

describe('wrapDomainRoutes', () => {
  beforeEach(() => {
    useNuxtApp.mockReturnValue({ $config: { public: { i18n: { defaultLocale: 'en', domainLocales: {} } } } })
    useRequestURL.mockReturnValue(new URL('https://fr.example.com'))
  })

  it('uses the last routes callback with its receiver, even when later layers only set other options', () => {
    const first = vi.fn(() => [])
    const app = {
      routes(input: readonly RouteRecordRaw[]) {
        expect(this).toBe(app)
        expect(input).toBe(routes)
        return custom
      },
    }
    const resolve = wrapDomainRoutes({ routes: first }, app, { hashMode: true })
    expect(resolve(routes)).toEqual([{ ...custom[0], path: '/custom' }])
    expect(first).not.toHaveBeenCalled()
  })

  it('forwards the merged router options when Nuxt calls the callback as a method', () => {
    const app = { routes: vi.fn(() => custom) }
    const merged = { sensitive: true, routes: wrapDomainRoutes(app) }
    merged.routes(routes)
    expect(app.routes.mock.contexts).toEqual([merged])
  })

  it('ignores nullish exports and entries without an own routes property', () => {
    const app = { routes: () => custom }
    const inherited = Object.create({ routes: () => [] })
    expect(wrapDomainRoutes(app, null, undefined, inherited)(routes)).toEqual([{ ...custom[0], path: '/custom' }])
    // @ts-expect-error A JavaScript router options file can export a primitive.
    expect(wrapDomainRoutes(app, false, 'options')(routes)).toEqual([{ ...custom[0], path: '/custom' }])
  })

  it('uses the original routes synchronously without a callback or when a layer explicitly clears it', () => {
    const first = vi.fn(() => [])
    const table = domainOptions.routes(routes)
    expect(table).toEqual([{ ...routes[0], path: '/about' }])
    expect(wrapDomainRoutes({ routes: first }, { routes: undefined })(routes)).toBe(table)
    expect(first).not.toHaveBeenCalled()
  })

  it.each([null, undefined])('uses the original routes when the callback returns %s', async (value) => {
    const table = domainOptions.routes(routes)
    expect(wrapDomainRoutes({ routes: () => value })(routes)).toEqual(table)
    expect(await wrapDomainRoutes({ routes: () => Promise.resolve(value) })(routes)).toEqual(table)
  })

  it('applies what the callback changes on the same routes for every request', () => {
    const table = [{ ...routes[0]! }]
    const resolve = wrapDomainRoutes({
      routes(input) {
        table[0]!.meta = { request: useNuxtApp.mock.calls.length }
        return input
      },
    })
    expect(resolve(table)).toMatchObject([{ path: '/about', meta: { request: 1 } }])
    expect(resolve(table)).toMatchObject([{ path: '/about', meta: { request: 2 } }])
  })

  it('captures the forwarded host before calling asynchronous app routes', async () => {
    const resolve = wrapDomainRoutes({
      async routes() {
        expect(useNuxtApp).toHaveBeenCalledTimes(1)
        expect(useRequestURL).toHaveBeenCalledWith({ xForwardedHost: true })
        const unavailable = () => { throw new Error('Nuxt app context lost') }
        useNuxtApp.mockImplementation(unavailable)
        useRequestURL.mockImplementation(unavailable)
        await Promise.resolve()
        return custom
      },
    })
    expect(await resolve(routes)).toEqual([{ ...custom[0], path: '/custom' }])
  })

  it('accepts a thenable without a catch method', async () => {
    const promise = Promise.resolve(custom)
    const resolve = wrapDomainRoutes({ routes: () => ({ then: promise.then.bind(promise) }) })
    expect(await resolve(routes)).toEqual([{ ...custom[0], path: '/custom' }])
  })

  it('propagates a rejection from asynchronous app routes', async () => {
    const error = new Error('Failed to load app routes')
    const resolve = wrapDomainRoutes({ routes: () => Promise.reject(error) })
    await expect(resolve(routes)).rejects.toBe(error)
  })
})
