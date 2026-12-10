import type { RouterConfig } from 'nuxt/schema'

// registered by a spec as the `routes` router option of a project or module (#4194)
export default {
  // asynchronous, the Nuxt context is gone by the time its result is turned into the host route table
  routes: async routes => routes.map(route => route.path.endsWith('/about') ? { ...route, sensitive: true } : route),
} satisfies RouterConfig
