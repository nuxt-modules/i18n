<template>
  <main data-parent="blog">
    <NuxtLink id="current-link" :to="$route.path">Current page</NuxtLink>
    <NuxtPage />
  </main>
</template>
