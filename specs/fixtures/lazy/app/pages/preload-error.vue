<script setup lang="ts">
import { createError } from '#imports'

if (import.meta.server && !import.meta.prerender) {
  throw createError({ statusCode: 500, fatal: true })
}
</script>

<template>
  <p id="recovered">{{ $t('nested.recovered') }}</p>
</template>
