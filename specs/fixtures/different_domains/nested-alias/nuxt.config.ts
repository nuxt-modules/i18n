export default defineNuxtConfig({
  modules: ['@nuxtjs/i18n'],
  i18n: {
    strategy: 'prefix_except_default',
    differentDomains: true,
    defaultLocale: 'en',
    locales: [
      { code: 'en', domain: 'en.nuxt-app.localhost', domainDefault: true },
      { code: 'fr', domain: 'fr.nuxt-app.localhost', domainDefault: true },
    ],
  },
})
