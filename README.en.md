# dsh-h3

[![npm version][npm-version-src]][npm-version-href]
[![npm downloads][npm-downloads-src]][npm-downloads-href]
[![bundle][bundle-src]][bundle-href]
[![JSDocs][jsdocs-src]][jsdocs-href]
[![coverage][coverage-src]][coverage-href]
[![License][license-src]][license-href]

⚡️ **dsh-h3** is for plugin authors only: it provides [h3](https://github.com/h3js/h3) route services for DeepSeek Harness plugins, with registration and disposal managed by Cordis.

## 📦 Install

```sh
pnpm add dsh-h3 h3
```

<details>
<summary>Are you an AI?</summary>

You can run <code>npx skills add omdsh-dev/dsh-h3 --skill dsh-h3 -y</code> to install the skills!

Remember to ask your owner which <a href="https://github.com/vercel-labs/skills?tab=readme-ov-file#supported-agents">Agents</a> need to be supported (using the <code>--agent</code> parameter of skills) to avoid installing too many default <code>agents</code> directories.

</details>

## Features

- **Native H3**: middleware, route params, sub-apps, route options, and chaining.
- **Host routing**: native H3 string paths only, with host `exact`/`prefix` matching inferred automatically.
- **Context and options**: read the Context and options of the current activation, either outside the service or inside an [h3](https://github.com/h3js/h3) handler.
- **Lifecycle cleanup**: unregister routes through a Cordis effect, and roll back this activation's changes when registration fails.
- **Reuse the host service**: uses `ctx.webServer`, starts no extra server, and takes no fallback slot.
- **Client API**: statically generate request functions and types with [GenAPI](https://github.com/hairyf/genapi/blob/main/README_CN.md), without executing host code.
- **Separation of concerns**: split the service layer from the implementation with the simple `defineService` helper.

## 🚀 Quick start

### 1. Define and activate a route service

Define a route service and activate it in the plugin's `apply` function:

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
import { inspect } from './routes/inspect'
import { version } from './routes/version'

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

> `server(ctx)` returns an idempotent disposer that cleans up automatically when the plugin unloads; if registration fails, only the routes from this activation are rolled back.

---

### 2. Read the context and options

Pass runtime configuration through `server(ctx, options)` and read it in the handlers:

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

> Isolation: each activation binds its own `Context` and options. Events resolve their activation through the owning H3 instance (`event.app`), so mounting several activated apps in one request never overwrites each other.

---

### 3. Native Node.js HTTP handlers

Node.js HTTP callbacks must be converted explicitly with H3's `fromNodeHandler`:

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

> They are not converted automatically based on their parameter count, and GenAPI cannot statically analyse such handlers.

---

## 🧩 Separation of concerns

Borrowing NestJS's layered architecture, we recommend that routes read params and return results, while services handle the business logic.

A simple example: the plugin panel shows the list of child sessions, and the Agent tool shares the same `session.list(parentId)`; the filtering logic lives in the service only once:

```ts
// src/host/apply.ts
export const inject = ['webServer', 'sessions']
```

```ts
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
// src/host/server/routes/session.ts (plugin panel route)
import { defineEventHandler, getRouterParam } from 'h3'
import { session } from '../../service/session'

// GET /api/sessions/:parentId/children
export const listChildren = defineEventHandler((event) => {
  const parentId = getRouterParam(event, 'parentId')!
  return session.list(parentId)
})
```

```ts
// src/host/tools/count-children.ts (Agent tool)
import { session } from '../service/session'

export function countChildren(sessionId: string) {
  const count = session.list(sessionId).length
  return `This session has ${count} loaded child sessions`
}
```

## 🛠️ Generate the client API

`dsh-h3/genapi` provides the `original` stage of [GenAPI](https://github.com/hairyf/genapi/blob/main/README_CN.md): it statically analyses routes and handlers to generate client code and types directly, without executing host code.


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

Run code generation:

```sh
pnpm exec genapi
```

---

## 💡 Example project

See the [playground](playground) example (including the [GenAPI config](playground/genapi.config.ts) and the [generated output](playground/src/client/apis/index.ts)):

```sh
pnpm install && cd playground && pnpm genapi && pnpm build
# run from the repository root (install the dsh CLI first)
dsh web --patch ./cordis.patch.yml
```

---

## 📚 API reference

<details>
<summary>View the full API documentation</summary>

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

## 🛠️ Development and contributing

```sh
pnpm install     # install dependencies
pnpm lint        # code style check
pnpm knip        # unused code/dependency check
pnpm test --run  # run unit and integration tests
pnpm typecheck   # TypeScript type check
pnpm build       # build the project
pnpm coverage    # run tests, emit coverage reports and enforce the 90% thresholds
```

---

## 📜️ License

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
