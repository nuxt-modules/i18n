import { addTypeTemplate } from 'nuxt/kit'

// other modules add their own options under `i18n` by augmenting `ModuleOptions` (#4138)
declare module '@nuxtjs/i18n' {
  interface ModuleOptions {
    augmentedOption?: boolean
  }
}

export default defineNuxtConfig({
  modules: [
    '@nuxtjs/i18n',
    // tells the type tests which route shape they are checking
    (_, nuxt) => {
      addTypeTemplate({
        filename: 'types/compact-routes.d.ts',
        getContents: () => `export {}\ndeclare global { type CompactRoutes = ${!!nuxt.options.i18n.experimental?.compactRoutes} }`,
      })
    },
  ],

  // both route shapes are type checked, `nuxi prepare --envName compact` generates the other
  $env: {
    compact: {
      i18n: { experimental: { compactRoutes: true } },
    },
  },

  experimental: {
    typedPages: true,
  },

  i18n: {
    defaultLocale: 'en',
    locales: ['en', 'nl'],
    strategy: 'prefix_except_default',
    detectBrowserLanguage: false,
    augmentedOption: true,
    experimental: { compactRoutes: false },
  },
})
