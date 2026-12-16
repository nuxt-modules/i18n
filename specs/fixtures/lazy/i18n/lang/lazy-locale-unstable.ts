export default defineI18nLocale(() => {
  if (import.meta.server && (globalThis as any).__failLocale) { throw new Error('unstable locale') }
  return { about: 'Unstable about' }
})
