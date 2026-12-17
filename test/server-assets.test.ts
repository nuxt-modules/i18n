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

// a short timeout: regressing to a cached pending read makes this test wait forever
test('a read that is still pending is not handed to later reads', { timeout: 1000 }, async () => {
  const readI18nAsset = await importReadI18nAsset()
  let settleFirst!: (value: string) => void
  getItemRaw.mockImplementationOnce(
    () =>
      new Promise<string>(resolve => {
        settleFirst = resolve
      })
  )

  // the first read is still pending, e.g. its request ended before the storage read settled
  const first = readI18nAsset('x.json')
  getItemRaw.mockResolvedValueOnce('{"a":1}')
  // a later request reads the key itself instead of waiting on that read
  await expect(readI18nAsset('x.json')).resolves.toEqual({ a: 1 })
  expect(getItemRaw).toHaveBeenCalledTimes(2)

  // the abandoned read still settles for its own caller
  settleFirst('{"a":2}')
  await expect(first).resolves.toEqual({ a: 2 })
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

test('dev does not overwrite newer cached messages with an older in-flight read', async () => {
  const { createAssetReader } = await import('../src/runtime/server/utils/assets')
  const readI18nAsset = createAssetReader(true)

  let settleReadA!: (value: string) => void
  let readAStarted!: () => void
  const readAReadingRaw = new Promise<void>(resolve => {
    readAStarted = resolve
  })

  getMeta.mockResolvedValue({ mtime: new Date(1) })
  getItemRaw.mockImplementationOnce(
    () =>
      new Promise<string>(resolve => {
        settleReadA = resolve
        readAStarted()
      })
  )

  const readA = readI18nAsset('x.json')
  await readAReadingRaw

  // file is rewritten before read A finishes
  getMeta.mockResolvedValue({ mtime: new Date(2) })
  getItemRaw.mockResolvedValueOnce('{"a":2}')
  await expect(readI18nAsset('x.json')).resolves.toEqual({ a: 2 })

  // slow read A resolves with stale content; caller gets it without overwriting newer cache
  settleReadA('{"a":1}')
  await expect(readA).resolves.toEqual({ a: 1 })

  await expect(readI18nAsset('x.json')).resolves.toEqual({ a: 2 })
  expect(getItemRaw).toHaveBeenCalledTimes(2)
})
