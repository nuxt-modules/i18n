import { defineNuxtPlugin } from '#imports'
import { useSwitchLocalePath } from '../composables/index'
import { escapeHtmlAttr } from '../shared/utils'
import { useComposableContext } from '../composable-context'

const identifier = __SWITCH_LOCALE_PATH_LINK_IDENTIFIER__
const switchLocalePathLinkWrapperExpr = new RegExp(
  [`<!--${identifier}-\\[(\\w+)\\]-->`, `.+?`, `<!--/${identifier}-->`].join(''),
  'g',
)

// any read of the html flattens vue's chunked string (up to ~0.6 ms on large pages), so it is only scanned
// when an href went stale or a server component is embedded - those render on route `/` in their own app
export function shouldScanSwitchLocalePathLinks(
  rendered: [locale: string, path: string][],
  switchLocalePath: (locale: string) => string,
  payloadData: Record<string, unknown>,
): boolean {
  return rendered.some(([locale, path]) => switchLocalePath(locale) !== path)
    || Object.values(payloadData).some(value => (value as { __nuxt_island?: unknown } | null)?.__nuxt_island)
}

export default defineNuxtPlugin({
  name: 'i18n:plugin:switch-locale-path-ssr',
  dependsOn: ['i18n:plugin'],
  setup(nuxt) {
    const switchLocalePath = useSwitchLocalePath(nuxt)
    const rendered = useComposableContext(nuxt).switchLocalePaths
    nuxt.hook('app:rendered', (ctx) => {
      if (ctx.renderResult?.html == null || !shouldScanSwitchLocalePathLinks(rendered, switchLocalePath, nuxt.payload.data)) {
        return
      }

      ctx.renderResult.html = ctx.renderResult.html.replaceAll(
        switchLocalePathLinkWrapperExpr,
        (match: string, p1: string) => {
          // interpolated into raw html, so it needs escaping vue would otherwise apply itself (#3042)
          const resolved = escapeHtmlAttr(switchLocalePath(p1 ?? ''))
          // replacer function - a `$` in the path would otherwise be read as a substitution pattern
          return match.replace(
            /href="([^"]+)"/,
            () => `href="${resolved || '#'}" ${!resolved && __I18N_STRICT_SEO__ ? 'data-i18n-disabled' : ''}`,
          )
        },
      )
    })
  },
})
