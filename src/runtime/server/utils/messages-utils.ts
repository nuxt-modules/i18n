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

  for (let key of keys) {
    let value = getNestedValue(obj, key)
    // vue-i18n falls back to the key itself when its path leads nowhere
    if (value === undefined && Object.hasOwn(obj, key)) {
      result[key as keyof typeof result] = obj[key as unknown as keyof T] as never
      continue
    }
    // `list[0]` - keep everything the brackets select from
    if (value === undefined && key.includes('[')) {
      key = key.slice(0, key.indexOf('[')) as K
      value = getNestedValue(obj, key)
    }
    // Only include keys that exist in the object
    if (value === undefined) { continue }
    // a picked parent holds this key already, by reference - setting it would write into `obj`
    if (hasParentIn(picked, key)) { continue }
    setNestedValue(result, key, value)
    picked.add(key)
  }
  return result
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
