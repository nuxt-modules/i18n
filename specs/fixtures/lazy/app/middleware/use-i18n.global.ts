export default defineNuxtRouteMiddleware((to) => {
  if ('useI18n' in to.query) {
    useI18n()
  }
  if (import.meta.client && 'guarded' in to.query) {
    useState('guarded').value = useNuxtApp().$i18n.t('nested.guarded')
    return abortNavigation()
  }
})
