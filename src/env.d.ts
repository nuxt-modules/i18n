declare namespace NodeJS {
  interface ProcessEnv {
    NODE_ENV: 'development' | 'production'
  }
}

declare let __IS_SSG__: boolean
declare let __IS_SSR__: boolean
declare let __TRAILING_SLASH__: boolean
declare let __PARALLEL_PLUGIN__: boolean
declare let __I18N_DOMAINS__: boolean

declare let __DYNAMIC_PARAMS_KEY__: string
declare let __DEFAULT_COOKIE_KEY__: string
declare let __NUXT_I18N_VERSION__: string
declare let __SWITCH_LOCALE_PATH_LINK_IDENTIFIER__: string
declare let __I18N_STRATEGY__: 'no_prefix' | 'prefix' | 'prefix_except_default' | 'prefix_and_default'
declare let __ROUTE_NAME_SEPARATOR__: string
declare let __ROUTE_NAME_DEFAULT_SUFFIX__: string
declare let __DEFAULT_DIRECTION__: 'ltr' | 'rtl' | 'auto'
declare let __I18N_CACHE__: boolean
declare let __I18N_CACHE_LIFETIME__: number
declare let __I18N_HTTP_CACHE_DURATION__: number
/** Locales whose messages can only be produced by running their loaders at runtime */
declare let __I18N_DYNAMIC_LOCALES__: string[]
/** Locales the messages endpoint has no response for - see `DeliveryConfig.undeliverable` */
declare let __I18N_UNDELIVERABLE_LOCALES__: string[]
/** Whether a vue-i18n config needs the Nuxt app, so nitro cannot resolve the options for it */
declare let __I18N_APP_CONTEXT_CONFIG__: boolean
declare let __I18N_PRELOAD__: boolean
/** Project has pages and strategy is not `no_prefix` */
declare let __I18N_ROUTING__: boolean
declare let __I18N_STRICT_SEO__: boolean
declare let __I18N_SERVER_REDIRECT__: boolean
/** Server route prefix for i18n message endpoints */
declare let __I18N_SERVER_ROUTE__: string
/** Client fetches prerendered messages from `app.cdnURL` instead of the relative origin */
declare let __I18N_CDN__: boolean
/** Per-locale content hash, used as the `:hash` segment of message routes */
declare let __I18N_LOCALE_HASHES__: Record<string, string>
/** Whether compact routes are enabled */
declare let __I18N_COMPACT_ROUTES__: boolean

declare module '#build/i18n-message-keys.mjs' {
  /** Keys which can be looked up by each component, as indexes into `keys` */
  const messageKeys: { keys: string[], modules: Record<string, number[]> }
  export default messageKeys
}
