/* eslint-disable @typescript-eslint/no-non-null-assertion */
import { createServer, request as httpRequest } from 'node:http'
import { fileURLToPath } from 'node:url'
import sirv from 'sirv'
import { x } from 'tinyexec'
import { getRandomPort, waitForPort } from 'get-port-please'
import type { FetchOptions } from 'ofetch'
import { $fetch as _$fetch, fetch as _fetch } from 'ofetch'
import * as _kit from '@nuxt/kit'
import { resolve } from 'pathe'
import { useTestContext } from './context'
import { request } from 'undici'

function toArray<T>(value: T | T[]): T[] {
  return Array.isArray(value) ? value : [value]
}

export async function startServer(env: Record<string, unknown> = {}) {
  const ctx = useTestContext()
  stopServer()
  const host = '127.0.0.1'
  const ports = ctx.options.port ? toArray(ctx.options.port) : [await getRandomPort(host)]
  ctx.url = `http://${host}:${ports[0]}`
  if (ctx.options.dev) {
    ctx.serverProcess = x('node', [fileURLToPath(new URL('./dev-server.mjs', import.meta.url))], {
      throwOnError: true,
      nodeOptions: {
        cwd: ctx.nuxt!.options.rootDir,
        stdio: 'inherit',
        env: {
          ...process.env,
          NUXT_TEST_DEV_OVERRIDES: JSON.stringify({ buildDir: ctx.nuxt!.options.buildDir }),
          _PORT: String(ports[0]), // Used by internal _dev command
          PORT: String(ports[0]),
          HOST: host,
          NODE_ENV: 'development',
          ...env
        }
      }
    })
    await waitForPort(ports[0], { retries: 32, host }).catch(() => {})
    let lastError
    for (let i = 0; i < 150; i++) {
      await new Promise(resolve => setTimeout(resolve, 100))
      try {
        const res = await $fetch(ctx.nuxt!.options.app.baseURL)
        if (!res.includes('__NUXT_LOADING__')) {
          return
        }
      } catch (e) {
        lastError = e
      }
    }
    ctx.serverProcess.kill()
    throw lastError || new Error('Timeout waiting for dev server!')
  } else if (ctx.options.prerender) {
    const handler = sirv(ctx.nuxt!.options.nitro!.output!.publicDir!, {
      dev: false,
      etag: true,
      single: false
    })

    ctx.staticServers = await Promise.all(
      ports.map(
        port =>
          new Promise<import('node:http').Server>((resolveListen, rejectListen) => {
            const server = createServer((req, res) => handler(req, res))
            server.once('error', rejectListen)
            server.listen(port, host, () => {
              server.off('error', rejectListen)
              resolveListen(server)
            })
          })
      )
    )
  } else {
    ctx.serverProcess = x('node', [resolve(ctx.nuxt!.options.nitro.output!.dir!, 'server/index.mjs')], {
      throwOnError: true,
      nodeOptions: {
        stdio: ['inherit', 'inherit', 'pipe', 'ipc'],
        env: {
          ...process.env,
          PORT: String(ports[0]),
          HOST: host,
          ...env
        }
      }
    })

    const hiddenLogs = ['[Vue Router warn]: No match found for location with path']
    ctx.serverProcess.process?.stderr?.on('data', (msg: string) => {
      const str = msg.toString().trim()
      if (hiddenLogs.some(w => str.includes(w))) return
      console.error(str)
    })

    await waitForPort(ports[0], { retries: process.env.CI ? 50 : 200, host, delay: process.env.CI ? 500 : 100 })

    // additional ports forward to the nitro server with the `Host` header intact, so one SSR
    // build can be addressed as multiple real origins (domain fixtures with browser tests)
    ctx.staticServers = await Promise.all(
      ports.slice(1).map(
        port =>
          new Promise<import('node:http').Server>((resolveListen, rejectListen) => {
            const server = createServer((req, res) => {
              const proxied = httpRequest(
                { host, port: ports[0], path: req.url, method: req.method, headers: req.headers },
                upstream => {
                  res.writeHead(upstream.statusCode || 500, upstream.headers)
                  upstream.pipe(res)
                }
              )
              proxied.on('error', () => (res.headersSent ? res.destroy() : res.writeHead(502).end()))
              req.pipe(proxied)
            })
            server.once('error', rejectListen)
            server.listen(port, host, () => {
              server.off('error', rejectListen)
              resolveListen(server)
            })
          })
      )
    )
  }
}

export function stopServer() {
  const ctx = useTestContext()
  ctx.serverProcess?.kill()
  ctx.serverProcess = undefined
  if (ctx.staticServers) {
    for (const server of ctx.staticServers) {
      server.closeAllConnections?.()
      server.close()
    }
    ctx.staticServers = undefined
  }
}

export function fetch(path: string, options?: any) {
  return _fetch(url(path), options)
}

export function $fetch(path: string, options?: FetchOptions) {
  return _$fetch(url(path), options)
}

export function undiciRequest(path: string, options?: Parameters<typeof request>[1]) {
  return request(url(path), options)
}

export function url(path: string, port?: number) {
  const ctx = useTestContext()
  if (!ctx.url) {
    throw new Error('url is not available (is server option enabled?)')
  }

  if (path.startsWith(ctx.url)) {
    return path
  }

  // replace port in url
  if (port != null) {
    return ctx.url.slice(0, ctx.url.lastIndexOf(':')) + `:${port}` + path
  }

  return ctx.url + path
}

/* eslint-enable @typescript-eslint/no-non-null-assertion */
