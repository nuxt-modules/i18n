import { useStorage } from '#i18n-server-runtime'

import type { DefineLocaleMessage, LocaleMessages } from 'vue-i18n'

export function createAssetReader(dev: boolean) {
  // asset content is immutable per deploy - parse each asset once and share the result,
  // consumers deep-copy out of loader results so the shared object is never mutated
  const parsed = new Map<string, LocaleMessages<DefineLocaleMessage>>()
  // dev rewrites an asset when its locale file is edited (see `setupNitro`)
  const modified = new Map<string, number | undefined>()

  return async (key: string) => {
    const storage = useStorage('assets/i18n')
    let mtime: number | undefined
    if (dev) {
      mtime = (await storage.getMeta(key, { nativeOnly: true })).mtime?.getTime()
      if (modified.get(key) !== mtime) {
        modified.set(key, mtime)
        parsed.delete(key)
      }
    }

    if (parsed.has(key)) {
      return parsed.get(key)!
    }

    // `getItemRaw` - `getItem` re-parses (`destr`) the full raw string on every call
    const raw = await storage.getItemRaw(key)
    if (raw == null) {
      throw new Error(`Missing messages asset '${key}' - the server build may be stale, try rebuilding.`)
    }
    // cache the parsed value, not the read: a pending promise belongs to the request that created
    // it and never settles once that request ended (Cloudflare Workers), so every later read of
    // the key would reject. Concurrent first reads each load once, which is cheap (#4261)
    const messages: LocaleMessages<DefineLocaleMessage> = JSON.parse(
      typeof raw === 'string' ? raw : new TextDecoder().decode(raw),
    )
    if (!dev || modified.get(key) === mtime) {
      parsed.set(key, messages)
    }
    return messages
  }
}

export const readI18nAsset = createAssetReader(!!import.meta.dev)
