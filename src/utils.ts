import type { Context as CordisContext } from '@deepseek-ai/cordis'
import type { H3Event } from 'h3'
import type { HostService, HostServiceInstance } from './index'
import { hostInstanceOf } from './instance'

type ServiceMethod = (...args: any[]) => any

/** Get the Cordis context from an active server or an H3 event. */
export function getServerContext<Context = CordisContext>(source: HostService<any> | H3Event): Context {
  return instanceOf(source).context as Context
}

/** Get the options passed to the server at activation. */
export function getServerOptions<Options>(source: HostService<Options> | H3Event): Options {
  return instanceOf(source).options
}

function instanceOf<Options>(source: HostService<Options> | H3Event): HostServiceInstance<Options> {
  const instance = typeof source === 'function'
    ? source.__host_instance
    : hostInstanceOf<Options>(source.app) ?? source?.context?.__host_instance as HostServiceInstance<Options> | undefined
  if (!instance)
    throw new TypeError('dsh-h3: service is not active or event does not belong to a host service')
  return instance
}

/** Require every service member to be a function in TypeScript and return the object unchanged at runtime. */
export function defineService<T extends Record<string, ServiceMethod>>(service: T): T {
  return service
}
