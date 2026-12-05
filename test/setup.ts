import { vi } from 'vitest'

// setup global constants
vi.stubGlobal('__I18N_CACHE__', false)
vi.stubGlobal('__I18N_CACHE_LIFETIME__', -1)
vi.stubGlobal('__I18N_HTTP_CACHE_DURATION__', 10)
vi.stubGlobal('__I18N_STRICT_SEO__', false)
vi.stubGlobal('__PARALLEL_PLUGIN__', false)

vi.stubGlobal('__TRAILING_SLASH__', false)
vi.stubGlobal('__I18N_DOMAINS__', false)

vi.stubGlobal('__ROUTE_NAME_SEPARATOR__', '___')
vi.stubGlobal('__ROUTE_NAME_DEFAULT_SUFFIX__', 'default')

vi.stubGlobal('__I18N_COMPACT_ROUTES__', false)
vi.stubGlobal('__DYNAMIC_PARAMS_KEY__', 'nuxtI18nInternal')
vi.stubGlobal('__DEFAULT_COOKIE_KEY__', 'i18n_redirected')
vi.stubGlobal('__SWITCH_LOCALE_PATH_LINK_IDENTIFIER__', 'nuxt-i18n-slp')

vi.stubGlobal('__I18N_ROUTING__', true)
vi.stubGlobal('__I18N_STRATEGY__', 'prefix_except_default')
vi.stubGlobal('__DEFAULT_DIRECTION__', 'ltr')

vi.stubGlobal('__IS_SSR__', true)
vi.stubGlobal('__IS_SSG__', false)
vi.stubGlobal('__I18N_CDN__', false)
vi.stubGlobal('__I18N_DYNAMIC_LOCALES__', [])
vi.stubGlobal('__I18N_UNDELIVERABLE_LOCALES__', [])
vi.stubGlobal('__I18N_STATIC_LOCALES__', [])
