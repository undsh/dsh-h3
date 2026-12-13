/// <reference types="@deepseek-ai/dsh-host-webserver" preserve="true" />

import type { Context } from '@deepseek-ai/cordis'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import type { H3Route } from 'h3'
import { ServerResponse } from 'node:http'
import { H3 } from 'h3'
import { toNodeHandler } from 'h3/node'
import { bindHostInstance } from './instance'

/** Cordis context and options for one server activation. */

export interface HostServiceInstance<Options = undefined> {
  context: Context
  options: Options
}

export type HostService<Options = undefined> = (undefined extends Options
  ? (ctx: Context, options?: Options) => () => void
  : (ctx: Context, options: Options) => () => void) & {
    __host_instance?: HostServiceInstance<Options>
  }

// ============================================================================
// 常量与预编译正则 (Constants)
// ============================================================================

/** Match the start of a dynamic route segment. */
const DYNAMIC_ROUTE_RE = /\/[^/]*[:*({]/

/** Define an H3 route service. Each activation registers routes on the host WebServer and returns a disposer. */

export function defineWebServer<Options = undefined>(setup: (app: H3) => void | H3): HostService<Options> {
  if (typeof setup !== 'function')
    throw new TypeError('dsh-h3: defineWebServer requires a setup callback')

  const server = function (ctx: Context, options?: Options): () => void {
    const webServer = ctx?.webServer
    if (typeof webServer?.register !== 'function') {
      throw new TypeError('dsh-h3: server(ctx) requires the webServer service')
    }

    const instance: HostServiceInstance<Options> = { context: ctx, options: options as Options }
    const app = new H3()
    bindHostInstance(app, instance)

    // 无法识别所属应用的手动分发事件没有可绑定的 H3 应用，退回事件上下文槽位；首个写入者即事件所属应用
    app.use((event) => {
      if (event.app === undefined && event.context.__host_instance === undefined)
        event.context.__host_instance = instance
    })

    const result = setup(app)
    if (result !== undefined && result !== app) {
      throw new TypeError('dsh-h3: setup must be synchronous and return nothing or the app')
    }

    // 按宿主路由分组整理已注册的 H3 路由
    const groups = new Map<string, { route: Omit<WebRoute, 'handler'>, methods: Set<string>, routes: H3Route[] }>()
    for (const h3Route of app['~routes']) {
      const route = hostRouteOf(h3Route.route!)
      const key = `${route.kind}\0${route.path}`

      let group = groups.get(key)
      if (!group) {
        group = { route, methods: new Set(), routes: [] }
        groups.set(key, group)
      }
      group.methods.add(h3Route.method ?? '')
      group.routes.push(h3Route)
    }

    const disposers: Array<() => void> = []
    const dispose = (): void => {
      // 倒序卸载服务
      for (const unregister of disposers.splice(0).reverse()) {
        unregister()
      }
      if (server.__host_instance === instance) {
        delete server.__host_instance
      }
    }

    try {
      for (const { route, methods, routes } of groups.values()) {
        // 宿主接管路径优先级：隔离 H3 避免 HEAD / all / patterns 溢出作用域
        const routedApp = new H3({ ...app.config, plugins: undefined })
        bindHostInstance(routedApp, instance)
        routedApp['~middleware'] = app['~middleware']

        for (const h3Route of routes) {
          routedApp['~addRoute'](h3Route)
        }

        const handler = toNodeHandler(routedApp)
        // 宿主自 0.2.3 起把路由默认标为 auth: 'required'；dsh-h3 不持有凭据策略，
        // 继续按升级前的公开行为注册，宿主的 Connection 来源检查仍然生效。
        const dispose = webServer.register({
          ...route,
          auth: 'anonymous',
          handler: async (req, res) => {
            const method = req.method ?? 'GET'

            // 检查请求方法是否被允许
            if (!methods.has('') && !methods.has(method) && !(method === 'HEAD' && methods.has('GET'))) {
              const allowed = new Set(methods)
              if (allowed.has('GET')) {
                allowed.add('HEAD')
              }
              res.writeHead(405, { allow: [...allowed].join(', ') })
              res.end()
              return
            }

            // 修正部分中间件导致的 res.end 回调缺失问题
            patchResponseEnd(res)
            await handler(req, res)
          },
        })
        disposers.push(dispose)
      }
    }
    catch (error) {
      dispose()
      throw error
    }

    server.__host_instance = instance
    return dispose
  } as HostService<Options>

  return server
}

// ============================================================================
// 辅助函数 (Helper Functions)
// ============================================================================

/**
 * Ensure the res.end callback runs after the response emits finish.
 */
function patchResponseEnd(res: ServerResponse): void {
  const originalEnd = res.end
  res.end = function (chunk?: string | Uint8Array | (() => void), encoding?: BufferEncoding | (() => void), callback?: () => void) {
    const done = typeof chunk === 'function' ? chunk : typeof encoding === 'function' ? encoding : callback
    const chunkData = typeof chunk === 'function' ? undefined : chunk
    const encodingStr = typeof encoding === 'string' ? encoding : 'utf8'

    if (this.writableEnded)
      return ServerResponse.prototype.end.call(this, chunkData, encodingStr, done)

    if (done)
      this.once('finish', done)

    return originalEnd.call(this, chunkData, encodingStr)
  }
}

/** Derive and validate the host route rule for an H3 pattern. */
function hostRouteOf(pattern: string): Omit<WebRoute, 'handler'> {
  const dynamicIndex = pattern.search(DYNAMIC_ROUTE_RE)

  if (dynamicIndex === 0) {
    throw new TypeError('dsh-h3: root-level patterns need a WebServer fallback; use a static prefix for named routes')
  }

  const kind = dynamicIndex < 0 ? 'exact' : 'prefix'
  const path = dynamicIndex < 0
    ? pattern === '/' ? pattern : pattern.replace(/\/$/, '')
    : pattern.slice(0, dynamicIndex)

  if (!path.startsWith('/') || path.startsWith('//') || (path !== '/' && path.endsWith('/')) || /[?#\\]/.test(path) || new URL(path, 'http://localhost').pathname !== path) {
    throw new TypeError('dsh-h3: route path must be an absolute pathname without a trailing slash')
  }

  return { kind, path }
}
