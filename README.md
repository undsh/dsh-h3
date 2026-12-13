# dsh-h3

[![npm version][npm-version-src]][npm-version-href]
[![npm downloads][npm-downloads-src]][npm-downloads-href]
[![bundle][bundle-src]][bundle-href]
[![JSDocs][jsdocs-src]][jsdocs-href]
[![coverage][coverage-src]][coverage-href]
[![License][license-src]][license-href]

⚡️ **dsh-h3** 仅适用于插件作者，为 DeepSeek Harness 插件提供 [h3](https://github.com/h3js/h3) 路由服务，通过 Cordis 管理注册与卸载。

## 📦 安装

```sh
pnpm add dsh-h3 h3
```

<details>
<summary>Are you an AI?</summary>

You can run <code>npx skills add omdsh-dev/dsh-h3 --skill dsh-h3 -y</code> to install the skills!

Remember to ask your owner which <a href="https://github.com/vercel-labs/skills?tab=readme-ov-file#supported-agents">Agents</a> need to be supported (using the <code>--agent</code> parameter of skills) to avoid installing too many default <code>agents</code> directories.

</details>

## 特性

- **原生 H3**：支持中间件、路由参数、子应用、路由选项和链式调用
- **宿主路由**：使用原生 H3 字符串路径，自动推导宿主的 exact/prefix 匹配
- **上下文与选项**：在服务外部或 [h3](https://github.com/h3js/h3) 处理器中读取本次激活的 Context 和选项
- **生命周期清理**：通过 Cordis effect 卸载路由，注册失败时回滚本次改动
- **复用宿主服务**：使用 `ctx.webServer`，不启动额外服务器、不占用 fallback
- **客户端 API**：可通过 [GenAPI](https://github.com/hairyf/genapi/blob/main/README_CN.md) 静态生成请求函数和类型，不执行宿主代码
- **关注点分离**：通过简易的 `defineService` 函数分离服务层模式，将关注点与实现分离

## 🚀 快速开始

### 1. 定义与激活路由服务

定义路由服务并在插件的 `apply` 函数中激活：

```ts
// src/host/server/routes/health.ts
import { defineEventHandler } from 'h3'

export const health = defineEventHandler(() => ({ status: 'ok' }))
```

```ts
import { defineWebServer } from 'dsh-h3'
// src/host/server/index.ts
import { defineEventHandler } from 'h3'
import { health } from './routes/health'
import { version } from './routes/version'
import { inspect } from './routes/inspect'

export const server = defineWebServer((app) => {
  app.get('/api/health', health)
  app.get('/api/version', version)
  app.get('/api/inspect/**', inspect)
})
```

```ts
// src/host/apply.ts
import type { Context } from '@deepseek-ai/cordis'
import { server } from './server'

export const inject = ['webServer']

export function apply(ctx: Context): void {
  ctx.effect(() => server(ctx), 'custom-label')
}
```

> `server(ctx)` 返回幂等的卸载函数，插件卸载时自动清理；若注册失败，仅回滚本次激活的路由。

---

### 2. 读取上下文与配置选项

通过 `server(ctx, options)` 传入运行时配置，并在处理器中读取：

```ts
// src/host/server/index.ts
import { defineWebServer } from 'dsh-h3'
import { status } from './routes/status'

export interface Options {
  startedAt: number
}

export const server = defineWebServer<Options>(app => app.get('/api/status', status))
```

```ts
// src/host/server/routes/status.ts
import type { Options } from '../index'
import { getServerContext, getServerOptions } from 'dsh-h3/utils'
import { defineEventHandler } from 'h3'

export const status = defineEventHandler((event) => {
  const ctx = getServerContext(event)
  const options = getServerOptions<Options>(event)

  return {
    port: ctx.webServer.port,
    uptimeMs: Date.now() - options.startedAt,
  }
})
```

> 隔离机制：每次激活独立绑定 `Context` 与选项，事件通过所属 H3 实例（`event.app`）解析归属，同一请求挂载多个已激活 app 也不会互相覆盖。

---

### 3. Node.js 原生 HTTP 处理器

Node.js HTTP 回调函数必须先通过 H3 的 `fromNodeHandler` 显式转换：

```ts
import { defineWebServer } from 'dsh-h3'
import { fromNodeHandler } from 'h3'

const server = defineWebServer((app) => {
  app.get('/api/text', fromNodeHandler((req, res) => {
    res.setHeader('content-type', 'text/plain; charset=utf-8')
    res.end(req.method)
  }))
})
```

> 不会根据参数数量自动转换，且 GenAPI 无法静态分析此类处理器

---

## 🧩 关注点分离

借鉴 NestJS 的分层架构，我们推荐路由负责读参数、返回结果，服务负责处理业务逻辑：

一个简单的例子，插件面板要展示子会话列表，Agent 工具两者共用 `session.list(parentId)`，只在服务里写一次筛选逻辑：

```ts
// src/host/apply.ts
export const inject = ['webServer', 'sessions']

// src/host/service/session.ts
import { defineService, getServerContext } from 'dsh-h3/utils'
import { server } from '../server'

export const session = defineService({
  list(parentId: string) {
    const ctx = getServerContext(server)
    return ctx.sessions.list()
      .filter(item => item.header.parentSession === parentId)
      .map(({ id, header }) => ({ id, createdAt: header.createdAt }))
  },
})
```

```ts
// src/host/server/routes/session.ts — 插件面板路由
import { defineEventHandler, getRouterParam } from 'h3'
import { session } from '../../service/session'

// GET /api/sessions/:parentId/children
export const listChildren = defineEventHandler((event) => {
  const parentId = getRouterParam(event, 'parentId')!
  return session.list(parentId)
})
```

```ts
// src/host/tools/count-children.ts — Agent 工具
import { session } from '../service/session'

export function countChildren(sessionId: string) {
  const count = session.list(sessionId).length
  return `当前会话有 ${count} 个已加载的子会话`
}
```

## 🛠️ 生成客户端 API

dsh-h3/genapi 提供 [GenAPI](https://github.com/hairyf/genapi/blob/main/README_CN.md) 的 `original` 阶段，通过静态分析路由与处理器直接生成客户端代码与类型，无需执行宿主代码。


```sh
pnpm add -D @genapi/core @genapi/pipeline @genapi/presets
```
```ts
// genapi.config.ts
import { defineConfig } from '@genapi/core'
import pipeline from '@genapi/pipeline'
import { fetch } from '@genapi/presets'
import { original } from 'dsh-h3/genapi'

export default defineConfig({
  preset: pipeline(
    fetch.ts.config,
    original,
    fetch.ts.parser,
    fetch.ts.compiler,
    fetch.ts.generate,
    fetch.ts.dest
  ),
  input: './src/host/server/index.ts',
  output: {
    main: 'src/client/apis/index.ts',
    type: 'src/client/apis/index.type.ts',
  },
})
```

执行生成：

```sh
pnpm exec genapi
```

---

## 💡 示例项目

查看 [playground](playground) 示例（含 [GenAPI 配置](playground/genapi.config.ts) 与[生成产物](playground/src/client/apis/index.ts)）：

```sh
pnpm install && cd playground && pnpm genapi && pnpm build
# 需在仓库根目录执行（提前安装 dsh CLI）
dsh web --patch ./cordis.patch.yml
```

---

## 📚 API 参考

<details>
<summary>查看完整 API 文档</summary>

### `dsh-h3`

<!-- automd:jsdocs src="./src/index.ts" headingLevel=3 -->

#### `defineWebServer(setup)`

Define an H3 route service. Each activation registers routes on the host WebServer and returns a disposer.

<!-- /automd -->

### `dsh-h3/utils`

<!-- automd:jsdocs src="./src/utils.ts" headingLevel=3 -->

#### `defineService(service)`

Require every service member to be a function in TypeScript and return the object unchanged at runtime.

#### `getServerContext(source)`

Get the Cordis context from an active server or an H3 event.

#### `getServerOptions(source)`

Get the options passed to the server at activation.

<!-- /automd -->

### `dsh-h3/genapi`

<!-- automd:jsdocs src="./src/genapi.ts" headingLevel=3 -->

#### `original(configRead)`

Extract routes and request and response types for GenAPI without executing the local server entry.

<!-- /automd -->

</details>

---

## 🛠️ 开发与贡献

```sh
pnpm install     # 安装依赖
pnpm lint        # 代码风格检查
pnpm knip        # 冗余代码/依赖检查
pnpm test --run  # 执行单元与集成测试
pnpm typecheck   # TypeScript 类型检查
pnpm build       # 项目构建
pnpm coverage    # 执行测试、生成覆盖率报告并校验 90% 阈值
```

---

## 📜️ 许可证

MIT

<!-- Badges -->

[npm-version-src]: https://img.shields.io/npm/v/dsh-h3?style=flat&colorA=080f12&colorB=1fa669
[npm-version-href]: https://npmjs.com/package/dsh-h3
[npm-downloads-src]: https://img.shields.io/npm/dm/dsh-h3?style=flat&colorA=080f12&colorB=1fa669
[npm-downloads-href]: https://npmjs.com/package/dsh-h3
[bundle-src]: https://img.shields.io/bundlephobia/minzip/dsh-h3?style=flat&colorA=080f12&colorB=1fa669&label=minzip
[bundle-href]: https://bundlephobia.com/result?p=dsh-h3
[license-src]: https://img.shields.io/github/license/omdsh-dev/dsh-h3.svg?style=flat&colorA=080f12&colorB=1fa669
[license-href]: https://github.com/omdsh-dev/dsh-h3/blob/main/LICENSE
[jsdocs-src]: https://img.shields.io/badge/jsdocs-reference-080f12?style=flat&colorA=080f12&colorB=1fa669
[jsdocs-href]: https://www.jsdocs.io/package/dsh-h3
[coverage-src]: https://codecov.io/gh/omdsh-dev/dsh-h3/graph/badge.svg
[coverage-href]: https://codecov.io/gh/omdsh-dev/dsh-h3
