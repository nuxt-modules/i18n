<script setup lang="ts">
import { useLocalePath } from '#i18n'

const localePath = useLocalePath()
</script>

<template>
  <div>
    <i18n-t id="component-key" keypath="nested.component" tag="p">
      <b>slot</b>
    </i18n-t>
    <p id="directive-key" v-t="'nested.directive'"></p>
    <p id="linked-key">{{ $t('nested.linked') }}</p>
    <p id="array-key">{{ $t('nested.list[0]') }}</p>
    <i18n-n id="number" :value="1234" tag="p" />
    <i18n-d id="date" :value="new Date(Date.UTC(2020, 0, 15, 12))" tag="p" />
    <NuxtLink id="link-home" :to="localePath('/')">{{ $t('about') }}</NuxtLink>
  </div>
</template>
