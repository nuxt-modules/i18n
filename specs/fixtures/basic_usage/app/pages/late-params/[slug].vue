<script lang="ts" setup>
const route = useRoute()
const product = await $fetch(`/api/products/${route.params.slug}`)
// registered after the link rendered, only the html scan can update it
const setI18nParams = useSetI18nParams()
setI18nParams(Object.fromEntries(Object.entries(product.slugs).map(([l, slug]) => [l, { slug }])))
</script>

<template>
  <div>{{ product.slugs }}</div>
</template>
