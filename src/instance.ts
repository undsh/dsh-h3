import type { HostServiceInstance } from './index'

// 绑定在 H3 应用上的实例槽位。使用 Symbol.for，让 index / utils 两个构建入口共享同一个键。
const hostInstanceKey = Symbol.for('dsh-h3.host-instance')

/** 把服务实例绑定到 H3 应用；应用是判断事件归属本次激活的唯一依据。 */
export function bindHostInstance<Options>(app: object, instance: HostServiceInstance<Options>): void {
  (app as Record<symbol, HostServiceInstance<Options>>)[hostInstanceKey] = instance
}

/** 读取 H3 应用上绑定的服务实例。 */
export function hostInstanceOf<Options>(app: object | undefined): HostServiceInstance<Options> | undefined {
  return app === undefined
    ? undefined
    : (app as Record<symbol, HostServiceInstance<Options> | undefined>)[hostInstanceKey]
}
