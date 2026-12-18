<script setup lang="ts">
import { ref, useState } from '#imports'
import { useI18nPreloadKeys, useLocalePath } from '#i18n'

const localePath = useLocalePath()
const show = ref('')
const state = ref('open')
const items = [{ label: 'nested.label' }]
const guarded = useState('guarded', () => '')

// joined, the build finds keys written as a whole
const runtimeKey = (...parts: string[]) => ['nested', ...parts].join('.')
useI18nPreloadKeys([runtimeKey('group')])
</script>

<template>
  <div>
    <i18n-t id="component-key" keypath="nested.component" tag="p"><b>slot</b></i18n-t>
    <p id="directive-key" v-t="'nested.directive'"></p>
    <p id="linked-key">{{ $t('nested.linked') }}</p>
    <p id="array-key">{{ $t('nested.list[0]') }}</p>
    <p id="state">{{ $t('nested.state.' + state) }}</p>

    <button id="show-known" @click="show = 'known'; state = 'closed'">known</button>
    <button id="show-runtime" @click="show = 'runtime'">runtime</button>
    <template v-if="show === 'known'">
      <p id="literal">{{ $t('posts') }}</p>
      <p v-for="item in items" :key="item.label" id="label">{{ $t(item.label) }}</p>
      <p id="registered">{{ $t(runtimeKey('group', 'first')) }}</p>
      <p id="absent">{{ $t('nested.absent') }}</p>
    </template>
    <p v-if="show === 'runtime'" id="runtime">{{ $t(runtimeKey('runtime')) }}</p>

    <p id="guarded">{{ guarded }}</p>
    <NuxtLink id="link-guarded" :to="localePath('/?guarded')">guarded</NuxtLink>
    <NuxtLink id="link-home" :to="localePath('/')">{{ $t('about') }}</NuxtLink>
  </div>
</template>
