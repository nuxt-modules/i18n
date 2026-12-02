<!-- adapted from nuxt/ui `docs/app/components/page/PageHero.vue` (8cd431c) -->
<template>
  <div aria-hidden="true" class="absolute inset-0 -z-10 pointer-events-none overflow-hidden">
    <div class="absolute inset-0 bg-[radial-gradient(var(--ui-border-accented)_1px,transparent_1px)] bg-size-[24px_24px] mask-[linear-gradient(to_bottom,transparent,black_20%,black_75%,transparent)]" />

    <div class="horizon absolute inset-x-0 bottom-0 h-45 bg-linear-to-t from-(--horizon-glow) to-transparent" />
    <div class="horizon absolute inset-x-0 bottom-0 h-px bg-[linear-gradient(to_right,transparent,var(--horizon-line)_30%,var(--horizon-line)_70%,transparent)]" />
  </div>
</template>

<style scoped>
.horizon {
  --horizon-glow: oklch(from var(--ui-primary) l c h / 0.15);
  --horizon-line: oklch(from var(--ui-primary) l c h / 0.9);
}
</style>
