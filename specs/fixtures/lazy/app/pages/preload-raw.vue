<script setup lang="ts">
import { useI18n } from '#i18n'

const { rt, getLocaleMessage } = useI18n()
const messages = getLocaleMessage('en') as { home: string }
</script>

<template>
  <p id="raw-message">{{ rt(messages.home) }}</p>
</template>
