// https://nuxt.com/docs/guide/directory-structure/nuxt.config
export default defineNuxtConfig({
  modules: ['@nuxtjs/i18n'],

  i18n: {
    locales: [
      { code: 'en', language: 'en-US', file: 'en.json', name: 'English' },
      { code: 'ja', language: 'ja-JP', file: 'ja.json', name: 'Japanese' },
      { code: 'fr', language: 'fr-FR', file: 'fr.yaml', name: 'French' }
    ],
    defaultLocale: 'en',
    detectBrowserLanguage: { redirectOn: 'root' },
    experimental: {
      localeDetector: './localeDetector.ts'
    }
  },

  $env: {
    'vite-server': {
      server: { builder: '@nuxt/vite-server' },
      i18n: { vueI18n: 'i18n.fallback.config.ts' }
    }
  },

  compatibilityDate: '2025-02-04'
})
