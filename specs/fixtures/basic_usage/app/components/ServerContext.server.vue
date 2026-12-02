<script setup lang="ts">
const hasContext = useRequestEvent()?.context.nuxtI18n != null
</script>

<template>
  <div>
    <span id="server-context">{{ hasContext }}</span>
    <SwitchLocalePathLink id="server-component-link-fr" locale="fr">fr</SwitchLocalePathLink>
  </div>
</template>
