<script setup lang="ts">
import { abortNavigation, definePageMeta, useNuxtApp, useState } from '#imports'

definePageMeta({
  middleware: () => {
    if (import.meta.server) { return }
    useState('guarded').value = useNuxtApp().$i18n.t('nested.guarded')
    return abortNavigation()
  }
})
</script>

<template>
  <div></div>
</template>
