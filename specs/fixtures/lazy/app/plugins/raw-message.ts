export default defineNuxtPlugin({
  dependsOn: ['i18n:plugin:route-locale-detect'],
  setup(nuxt) {
    if (useRoute().path !== '/preload-raw') { return }
    useState('raw').value = (nuxt.$i18n.getLocaleMessage('en') as { home?: string }).home
  }
})
