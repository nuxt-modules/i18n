<script setup lang="ts">
// keeps hydration pending past `app:mounted`
await new Promise(resolve => setTimeout(resolve, 100))
</script>

<template>
  <div>Foo (group)</div>
</template>
