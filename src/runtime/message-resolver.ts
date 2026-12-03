import { resolveValue } from '@intlify/core'

import type { MessageResolver, PathValue } from '@intlify/core'

/** Paths resolved so far in each message tree that every request reads by reference */
const resolved = new WeakMap<object, Map<string, PathValue>>()

/**
 * Marks a message tree as immutable and shared between requests, which lets the paths resolved in
 * it be reused by all of them.
 */
export function shareResolvedPaths(tree: object) {
  if (!resolved.has(tree)) { resolved.set(tree, new Map()) }
}

/**
 * A message resolver that walks a key path once per shared tree instead of once per `t()` call.
 * Any other tree goes to `resolve` as before - a private copy can change between two lookups.
 */
export function createSharedMessageResolver(resolve: MessageResolver = resolveValue): MessageResolver {
  // a request renders in one locale, so consecutive lookups read the same tree
  let last: unknown
  let paths: Map<string, PathValue> | undefined

  return (obj, path) => {
    if (obj !== last) {
      last = obj
      paths = obj != null && typeof obj === 'object' ? resolved.get(obj) : undefined
    }
    if (paths === undefined) { return resolve(obj, path) }

    let value = paths.get(path)
    if (value === undefined) {
      value = resolve(obj, path)
      // a tree holds a fixed number of paths, while the keys missing from it can be anything
      if (value != null) { paths.set(path, value) }
    }
    return value
  }
}
