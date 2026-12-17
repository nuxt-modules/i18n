import { defineNuxtPlugin } from '#imports'

// TODO: remove in v11, plugins of other projects can depend on it
export default defineNuxtPlugin({
  name: 'i18n:plugin:preload',
  dependsOn: ['i18n:plugin'],
})
