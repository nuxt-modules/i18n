<script lang="ts" setup>
import { useI18n, useSetI18nParams } from '#i18n'
import { onMounted, ref, useId, useRoute } from '#imports'

const product = ref()
const { locale } = useI18n()
const route = useRoute()

const setI18nParams = useSetI18nParams({ canonicalQueries: ['canonical'] })
product.value = await $fetch(`/api/products/${route.params.slug}`)
if (product.value != null) {
  const availableLocales = Object.keys(product.value.slugs)
  const slugs: Record<string, string> = {}

  for (const l of availableLocales) {
    slugs[l] = { slug: product.value.slugs[l] }
  }

  setI18nParams(slugs)
}

const id = useId()
const clientId = ref()
onMounted(() => (clientId.value = id))
</script>

<template>
  <div>
    <section class="product">{{ product?.name?.[locale] }}</section>
    <span :id="id" class="use-id">{{ clientId }}</span>
  </div>
</template>

<style>
.product {
  padding: 1em 0.5em;
}
</style>
