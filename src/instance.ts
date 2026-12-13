import type { HostServiceInstance } from './index'

// 绑定在 H3 应用上的实例槽位。使用 Symbol.for，让 index / utils 两个构建入口共享同一个键。
const hostInstanceKey = Symbol.for('dsh-h3.host-instance')

/** Bind a service instance to the H3 app so its events resolve to this activation. */
export function bindHostInstance<Options>(app: object, instance: HostServiceInstance<Options>): void {
  (app as Record<symbol, HostServiceInstance<Options>>)[hostInstanceKey] = instance
}

/** Read the service instance bound to an H3 app. */
export function hostInstanceOf<Options>(app: object | undefined): HostServiceInstance<Options> | undefined {
  return app === undefined
    ? undefined
    : (app as Record<symbol, HostServiceInstance<Options> | undefined>)[hostInstanceKey]
}
