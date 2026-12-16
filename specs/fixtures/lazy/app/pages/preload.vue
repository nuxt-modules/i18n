<script setup lang="ts">
import { ref } from 'vue'
import { useState } from '#imports'
import { useI18n, useI18nPreloadKeys, useLocalePath } from '#i18n'

const localePath = useLocalePath()
const show = ref(false)
const guarded = useState('guarded', () => '')
const { setPostTranslationHandler } = useI18n()

// `greeting` is a message function in `de` which throws without its parameters, and missing elsewhere
let handled = 0
setPostTranslationHandler((message) => {
  handled++
  return message
})
// joined, the build finds keys written as a whole
const registered = ['nested', 'registered'].join('.')
const group = ['nested', 'group'].join('.')
useI18nPreloadKeys([registered, group, 'greeting'])
setPostTranslationHandler(null)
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
    <button id="show-registered" @click="show = true">show</button>
    <template v-if="show">
      <p id="registered-key">{{ $t(registered) }}</p>
      <p id="registered-group-key">{{ $t([group, 'first'].join('.')) }}</p>
    </template>
    <p id="handled">{{ handled }}</p>
    <p id="guarded">{{ guarded }}</p>
    <NuxtLink id="link-guarded" :to="localePath('/preload-guarded')">guarded</NuxtLink>
    <NuxtLink id="link-home" :to="localePath('/')">{{ $t('about') }}</NuxtLink>
  </div>
</template>
