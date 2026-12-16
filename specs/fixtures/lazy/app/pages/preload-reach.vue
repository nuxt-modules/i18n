<script setup lang="ts">
import { ref } from 'vue'

const show = ref('')
const state = ref('open')
const items = [{ label: 'nested.label' }]
const runtimeKey = ['nested', 'runtime'].join('.')
</script>

<template>
  <div>
    <p id="state">{{ $t('nested.state.' + state) }}</p>
    <button id="show-known" @click="show = 'known'; state = 'closed'">known</button>
    <button id="show-runtime" @click="show = 'runtime'">runtime</button>
    <template v-if="show === 'known'">
      <p id="literal">{{ $t('posts') }}</p>
      <p v-for="item in items" :key="item.label" id="label">{{ $t(item.label) }}</p>
      <p id="absent">{{ $t('nested.absent') }}</p>
    </template>
    <p v-if="show === 'runtime'" id="runtime">{{ $t(runtimeKey) }}</p>
  </div>
</template>
