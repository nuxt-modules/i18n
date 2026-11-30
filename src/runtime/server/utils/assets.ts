import { useStorage } from '#i18n-server-runtime'

import type { DefineLocaleMessage, LocaleMessages } from 'vue-i18n'

export function createAssetReader(dev: boolean) {
  // asset content is immutable per deploy - parse each asset once and share the result,
  // consumers deep-copy out of loader results so the shared object is never mutated
  const parsed = new Map<string, Promise<LocaleMessages<DefineLocaleMessage>>>()
  // dev rewrites an asset when its locale file is edited (see `setupNitro`)
  const modified = new Map<string, number | undefined>()

  return async (key: string) => {
    const storage = useStorage('assets/i18n')
    if (dev) {
      const mtime = (await storage.getMeta(key, { nativeOnly: true })).mtime?.getTime()
      if (modified.get(key) !== mtime) {
        modified.set(key, mtime)
        parsed.delete(key)
      }
    }

    if (!parsed.has(key)) {
      // `getItemRaw` - `getItem` re-parses (`destr`) the full raw string on every call
      const promise = storage.getItemRaw(key).then((raw) => {
        if (raw == null) {
          throw new Error(`Missing messages asset '${key}' - the server build may be stale, try rebuilding.`)
        }
        return JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw))
      })
      parsed.set(key, promise)
      // never memoize failures - transient read errors (e.g. during prerender) should retry
      promise.catch(() => parsed.delete(key))
    }
    return parsed.get(key)!
  }
}

export const readI18nAsset = createAssetReader(!!import.meta.dev)
