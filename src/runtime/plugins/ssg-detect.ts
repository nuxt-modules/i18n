import { defineNuxtPlugin } from '#imports'
import { useNuxtI18nContext } from '../context'
import { detectLocale } from '../utils'

export default defineNuxtPlugin({
  name: 'i18n:plugin:ssg-detect',
  dependsOn: ['i18n:plugin', 'i18n:plugin:route-locale-detect', 'i18n:plugin:preload'],
  enforce: 'post',
  setup(nuxt) {
    if (!__IS_SSG__ || !__I18N_ROUTING__) { return }

    const ctx = useNuxtI18nContext(nuxt)
    // NOTE: avoid hydration mismatch for SSG mode
    nuxt.hook('app:mounted', async () => {
      if (ctx.deferred) { return }
      const detected = detectLocale(nuxt, nuxt.$router.currentRoute.value)
      await nuxt.runWithContext(() => nuxt.$i18n.setLocale(detected))
      ctx.initial = false
    })
  },
})
