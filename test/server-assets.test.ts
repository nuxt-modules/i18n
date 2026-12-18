import { beforeEach, expect, test, vi } from 'vitest'

const { getItemRaw, getMeta } = vi.hoisted(() => ({ getItemRaw: vi.fn(), getMeta: vi.fn() }))
vi.mock('#i18n-server-runtime', () => ({ useStorage: () => ({ getItemRaw, getMeta }) }))

// fresh module per test - the memo is module-scope
async function importReadI18nAsset() {
  return (await import('../src/runtime/server/utils/assets')).readI18nAsset
}

beforeEach(() => {
  vi.resetModules()
  getItemRaw.mockReset()
  getMeta.mockReset()
})

test('parses an asset once and memoizes the result', async () => {
  const readI18nAsset = await importReadI18nAsset()
  getItemRaw.mockResolvedValue('{"a":1}')

  await expect(readI18nAsset('x.json')).resolves.toEqual({ a: 1 })
  await expect(readI18nAsset('x.json')).resolves.toEqual({ a: 1 })
  expect(getItemRaw).toHaveBeenCalledTimes(1)
})

test('reads each key separately', async () => {
  const readI18nAsset = await importReadI18nAsset()
  getItemRaw.mockResolvedValueOnce('{"a":1}').mockResolvedValueOnce('{"b":2}')

  await expect(readI18nAsset('a.json')).resolves.toEqual({ a: 1 })
  await expect(readI18nAsset('b.json')).resolves.toEqual({ b: 2 })
  expect(getItemRaw).toHaveBeenCalledTimes(2)
})

test('decodes binary values', async () => {
  const readI18nAsset = await importReadI18nAsset()
  getItemRaw.mockResolvedValue(new TextEncoder().encode('{"b":2}'))

  await expect(readI18nAsset('y.json')).resolves.toEqual({ b: 2 })
})

test('throws a named error for missing assets', async () => {
  const readI18nAsset = await importReadI18nAsset()
  getItemRaw.mockResolvedValue(null)

  await expect(readI18nAsset('missing.json')).rejects.toThrow(`Missing messages asset 'missing.json'`)
})

test('does not memoize failures, reads succeed after a transient error', async () => {
  const readI18nAsset = await importReadI18nAsset()
  getItemRaw.mockRejectedValueOnce(new Error('EBUSY')).mockResolvedValueOnce('{"c":3}')

  await expect(readI18nAsset('c.json')).rejects.toThrow('EBUSY')
  await expect(readI18nAsset('c.json')).resolves.toEqual({ c: 3 })
  expect(getItemRaw).toHaveBeenCalledTimes(2)
})

// #4261 - on Cloudflare Workers a read stays pending forever once the request that started it ends
test('a read that never settles does not block later reads', async () => {
  const readI18nAsset = await importReadI18nAsset()
  getItemRaw.mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce('{"a":1}')

  void readI18nAsset('x.json')
  const second = readI18nAsset('x.json')
  // asserted first - awaiting a shared pending read would hang the test instead of failing it
  expect(getItemRaw).toHaveBeenCalledTimes(2)
  await expect(second).resolves.toEqual({ a: 1 })
})

test('concurrent first reads share one parsed result', async () => {
  const readI18nAsset = await importReadI18nAsset()
  getItemRaw.mockResolvedValue('{"a":1}')

  const [first, second] = await Promise.all([readI18nAsset('x.json'), readI18nAsset('x.json')])
  expect(getItemRaw).toHaveBeenCalledTimes(2)
  expect(second).toBe(first)
})

test('dev re-reads an asset once it is rewritten', async () => {
  const { createAssetReader } = await import('../src/runtime/server/utils/assets')
  const readI18nAsset = createAssetReader(true)
  getMeta.mockResolvedValue({ mtime: new Date(1) })
  getItemRaw.mockResolvedValueOnce('{"a":1}').mockResolvedValueOnce('{"a":2}')

  await expect(readI18nAsset('x.json')).resolves.toEqual({ a: 1 })
  await expect(readI18nAsset('x.json')).resolves.toEqual({ a: 1 })
  expect(getItemRaw).toHaveBeenCalledTimes(1)

  getMeta.mockResolvedValue({ mtime: new Date(2) })
  await expect(readI18nAsset('x.json')).resolves.toEqual({ a: 2 })
  expect(getItemRaw).toHaveBeenCalledTimes(2)
})
