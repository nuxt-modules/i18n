<script setup lang="ts">
import { useI18n } from '#i18n'

const { t } = useI18n({ useScope: 'local' })
if (import.meta.server) {
  await new Promise(resolve => setTimeout(resolve, 300))
}
</script>

<template>
  <p id="local-linked">{{ t('title') }}</p>
</template>

<i18n lang="json">
{ "en": { "title": "Local @:nested.deep" } }
</i18n>
