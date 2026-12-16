import { defineEventHandler, getQuery } from 'h3'

export default defineEventHandler((event) => {
  ;(globalThis as any).__failLocale = getQuery(event).fail === 'true'
  return null
})
