import { useStorage } from '#i18n-server-runtime'

import type { DefineLocaleMessage, LocaleMessages } from 'vue-i18n'

export function createAssetReader(dev: boolean) {
  // asset content is immutable per deploy - parse each asset once and share the result,
  // consumers deep-copy out of loader results so the shared object is never mutated
  const parsed = new Map<string, { mtime: number | undefined, value: LocaleMessages<DefineLocaleMessage> }>()

  return async (key: string) => {
    const storage = useStorage('assets/i18n')
    // dev rewrites an asset when its locale file is edited (see `setupNitro`)
    const mtime = dev ? (await storage.getMeta(key, { nativeOnly: true })).mtime?.getTime() : undefined

    const current = () => {
      const asset = parsed.get(key)
      return asset && asset.mtime === mtime ? asset : undefined
    }

    let asset = current()
    if (!asset) {
      // only a finished read is shared - a pending one belongs to the request that started it, and
      // Cloudflare Workers never settles it once that request has ended (#4261)
      // `getItemRaw` - `getItem` re-parses (`destr`) the full raw string on every call
      const raw = await storage.getItemRaw(key)
      if (raw == null) {
        throw new Error(`Missing messages asset '${key}' - the server build may be stale, try rebuilding.`)
      }

      // requests arriving during a read each start their own, the first to finish parses for all
      asset = current()
      if (!asset) {
        asset = { mtime, value: JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw)) }
        parsed.set(key, asset)
      }
    }
    return asset.value
  }
}

export const readI18nAsset = createAssetReader(!!import.meta.dev)
