import type { I18nNuxtContext } from '../context'
import type { Nuxt } from '@nuxt/schema'
import { logger, normalizeDomainLocale } from '../utils'
import { checkLayerOptions } from '../layers'
import { DEFAULT_OPTIONS } from '../constants'
import { isFunction, isString } from '@intlify/shared'

export function prepareOptions(ctx: I18nNuxtContext, nuxt: Nuxt) {
  const { options, rawOptions } = ctx
  checkLayerOptions(ctx, nuxt)

  /**
   * Check conflicting options
   */
  if (options.bundle.compositionOnly && options.types === 'legacy') {
    throw new Error(
      '[nuxt-i18n] `bundle.compositionOnly` option and `types` option are conflicting: '
      + `bundle.compositionOnly: ${options.bundle.compositionOnly}, types: ${JSON.stringify(options.types)}`,
    )
  }

  // inline module options are only part of the resolved `options`
  if (options.types === 'legacy') {
    logger.warn('`types: \'legacy\'` is deprecated and will be removed in v11, only `\'composition\'` types will be supported.')
  }

  for (const key of ['routesNameSeparator', 'defaultLocaleRouteNameSuffix'] as const) {
    if (rawOptions[key] != null || options[key] !== DEFAULT_OPTIONS[key]) {
      logger.warn(`\`${key}\` is deprecated and will be removed in v11.`)
    }
  }

  if (isFunction(options.baseUrl)) {
    logger.warn('Configuring `baseUrl` as a function is deprecated and will be removed in v11, use a string or runtime config instead.')
  }

  if (rawOptions.autoDeclare && nuxt.options.imports.autoImport === false) {
    logger.warn(
      'Disabling `autoImports` in Nuxt is not compatible with `autoDeclare`, either enable `autoImports` or disable `autoDeclare`.',
    )
  }

  const { strategy, defaultLocale, multiDomainLocales } = options

  if (strategy.endsWith('_default') && !defaultLocale && !multiDomainLocales) {
    logger.warn(
      `The \`${strategy}\` i18n strategy${rawOptions.strategy == null ? ' (used by default)' : ''} needs \`defaultLocale\` to be set.`,
    )
  }

  if (multiDomainLocales) {
    // `domain` normalizes into `domains` and configures the feature just as well
    const hasDomainLocales = (options.locales || []).some(
      locale => !isString(locale) && normalizeDomainLocale(locale).domains.length,
    )

    if (!hasDomainLocales) {
      logger.warn(
        `Locale \`domains\` must be configured when \`multiDomainLocales\` is enabled.`,
      )
    }
  }

  if (nuxt.options.experimental.scanPageMeta === false) {
    logger.warn(
      'Route localization features (e.g. custom name, prefixed aliases) require Nuxt\'s `experimental.scanPageMeta` to be enabled.\nThis feature will be enabled in future Nuxt versions (https://github.com/nuxt/nuxt/pull/27134), check out the docs for more details: https://nuxt.com/docs/guide/going-further/experimental-features#scanpagemeta',
    )
  }

  // only when enabled by the project, the routes of other projects fall back without a warning
  if (rawOptions.experimental?.compactRoutes) {
    const conflicts: string[] = []
    if (strategy === 'no_prefix') { conflicts.push('`strategy: "no_prefix"`') }
    if (options.differentDomains) { conflicts.push('`differentDomains`') }
    if (multiDomainLocales) { conflicts.push('`multiDomainLocales`') }
    if (conflicts.length) {
      logger.warn(
        `\`experimental.compactRoutes\` is enabled but has no effect due to incompatible option(s): ${conflicts.join(', ')}. Routes will fall back to per-locale duplication.`,
      )
    }
  }
}
