import type { RouterConfig } from 'nuxt/schema'

export default {
  routes(routes) {
    return routes.map(route => route.path === '/fr/blog' ? { ...route, alias: '/fr/optional-blog' } : route)
  },
} satisfies RouterConfig
