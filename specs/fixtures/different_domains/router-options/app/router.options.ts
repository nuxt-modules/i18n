import type { RouterConfig } from 'nuxt/schema'

export default {
  linkActiveClass: 'app-active',
  async routes(routes) {
    return routes.map((route) => {
      if (route.path !== '/fr/blog' || !route.children) { return route }
      return {
        ...route,
        children: route.children
          .filter(child => child.name !== 'blog-article___fr')
          .map(child => ({ ...child, strict: true, sensitive: true })),
      }
    })
  },
} satisfies RouterConfig
