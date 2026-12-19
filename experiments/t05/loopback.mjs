// Test-only guard for the SDK's Node TCP connections. Named pipes are used by IPC.
import { Socket } from 'node:net'

const connect = Socket.prototype.connect
const allowed = new URL(process.env.DEEPSEEK_BASE_URL)
if (allowed.hostname !== '127.0.0.1' || !allowed.port) throw Error('Invalid mock endpoint')
Socket.prototype.connect = function (...args) {
  const [target, host] = Array.isArray(args[0]) ? args[0] : args
  const path = typeof target === 'string' ? target : target?.path
  const pipe = typeof path === 'string' && path.startsWith('\\\\.\\pipe\\')
  if (!pipe && ((target?.host ?? host) !== allowed.hostname || String(target?.port ?? target) !== allowed.port)) {
    throw Error('T05 blocked an unexpected network connection')
  }
  return connect.apply(this, args)
}
