/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Utility type to pick properties from an object based on a list of keys,
 */
type NestedPick<T, K extends string> = {
  [P in K extends `${infer A}.${string}` ? A : K & keyof T]: P extends `${infer A}.${infer B}`
    ? A extends keyof T
      ? T[A] extends object
        ? NestedPick<T[A], B>
        : never //  A non-object in the path
      : never //  A is not a key of T
    : P extends keyof T
      ? T[P]
      : never // P is not a key of T
}

/**
 * Picks properties from an object based on a list of keys, allowing for
 * nested keys using dot notation.
 */
export function pickNested<T extends object, K extends string>(keys: K[], obj: T): Partial<NestedPick<T, K>> {
  const result: Partial<NestedPick<T, K>> = {}
  const picked = new Set<string>()

  for (const key of keys) {
    // `list[0]` - keep everything the brackets select from
    const path = key.split('[', 1)[0]!
    const value = getNestedValue(obj, path)
    // vue-i18n falls back to the key itself when its path leads nowhere, keeping both leaves that to the client
    if (Object.hasOwn(obj, key)) {
      result[key as keyof typeof result] = obj[key as unknown as keyof T] as never
    }
    // Only include keys that exist in the object
    if (value == null) { continue }
    // a picked parent holds this key already, by reference - setting it would write into `obj`
    if (hasParentIn(picked, path)) { continue }
    setNestedValue(result, path, value)
    picked.add(path)
  }
  return result
}

const isAST = (value: object) => ('type' in value && value.type === 0) || ('t' in value && value.t === 0)
const LINK_RE = /@(?:\.\w+)?:(?:\{'([^']+)'\}|([^\s{}@|()]+))/g

function getMessage(source: any, key: string) {
  if (!source) { return }
  return getNestedValue(source, key.split('[', 1)[0]!) ?? (Object.hasOwn(source, key) ? source[key] : undefined)
}

export const hasMessage = (source: unknown, key: string) => getMessage(source, key) != null

/** The keys a message links to, from its source or its compiled form */
function* getLinkedKeys(value: any): Generator<string> {
  if (typeof value === 'string') {
    for (const [, quoted, key] of value.matchAll(LINK_RE)) { yield (quoted ?? key)! }
    return
  }
  if (!value || typeof value !== 'object') { return }
  // compiled linked message, its key is a literal unless it is interpolated
  if ((value.type ?? value.t) === 6) {
    const key = value.key ?? value.k
    const literal = key?.value ?? key?.v
    if (typeof literal === 'string') { yield literal }
  }
  for (const child of Object.values(value)) { yield* getLinkedKeys(child) }
}

/**
 * Track keys which have not been looked up in the locales these resolve in, including the messages these link to
 */
export function trackKeys(keys: Iterable<string>, chain: string[], messages: Record<string, any>, track: (key: string, locale: string) => void) {
  const seen = new Set<string>()
  const visit = (key: string, locales: string[]) => {
    const id = `${locales[0]}:${key}`
    if (seen.has(id)) { return }
    seen.add(id)
    for (const locale of locales) {
      const value = getMessage(messages[locale], key)
      if (value == null) { continue }
      track(key, locale)
      // links resolve in the locale of the message first
      for (const link of getLinkedKeys(value)) { visit(link, [locale, ...chain]) }
      // a fallback can have messages which are missing from an object
      if (typeof value !== 'object' || isAST(value)) { return }
    }
  }
  for (const key of keys) { visit(key, chain) }
}

function hasParentIn(keys: Set<string>, key: string) {
  for (let dot = key.indexOf('.'); dot !== -1; dot = key.indexOf('.', dot + 1)) {
    if (keys.has(key.slice(0, dot))) { return true }
  }
  return false
}

/**
 * Helper function to get a value from an object using dot notation.
 */
export function getNestedValue<T extends object, K extends string>(obj: T, key: K): any {
  const parts = key.split('.')
  let current: any = obj

  for (const part of parts) {
    // own properties only - `in` would also find `constructor` and other inherited members
    if (current && typeof current === 'object' && Object.hasOwn(current, part)) {
      current = current[part as keyof typeof current]
    } else {
      return undefined // Key not found
    }
  }
  return current
}

/**
 * Helper function to set a value in an object using dot notation, creating
 * nested objects as necessary.
 */
export function setNestedValue<T extends object, K extends string, V = any>(obj: T, key: K, value: V): void {
  const parts = key.split('.')
  let current: any = obj

  // Iterate over all parts except the last one
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i]!
    // Create nested object if it doesn't exist - an inherited member is not one, it would lead into a built-in
    if (!Object.hasOwn(current, part) || !current[part]) { current[part] = {} }
    current = current[part]
  }

  // Set the value for the last part
  const lastPart = parts[parts.length - 1]!
  current[lastPart] = value
}
