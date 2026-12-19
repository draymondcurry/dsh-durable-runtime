// Test-only Node TCP guard. CLI and baseline only get the model port.
import { Socket } from 'node:net'

const model = new URL(process.env.DEEPSEEK_BASE_URL)
const service = process.env.T07_HTTP_PORT
if (model.origin !== process.env.DEEPSEEK_BASE_URL || model.protocol !== 'http:' ||
    model.hostname !== '127.0.0.1' || !model.port ||
    (service !== undefined && (!/^[1-9]\d{0,4}$/.test(service) || +service>65535 || service===model.port))) {
  throw Error('Invalid T07 endpoints')
}

const connect = Socket.prototype.connect
Socket.prototype.connect = function (...args) {
  const [target, host] = Array.isArray(args[0]) ? args[0] : args
  const path = typeof target === 'string' ? target : target?.path
  const port = String(target?.port ?? target)
  const pipe = typeof path === 'string' && path.startsWith('\\\\.\\pipe\\')
  if (!pipe && ((target?.host ?? host) !== '127.0.0.1' || (port!==model.port && port!==service))) {
    process.stderr.write('T07 blocked network destination\n')
    throw Error('T07 blocked network destination')
  }
  // Count actual TCP attempts, including refused connections that have no HTTP audit.
  if (!pipe && port===service && process.env.T07_TRACE_TCP==='1') {
    const trace = event => process.stderr.write('T07_TCP '+JSON.stringify({
      event, pid:process.pid, utc:new Date().toISOString(), port:Number(port),
    })+'\n')
    trace('attempt')
    this.once('connect',()=>trace('connected'))
    this.once('error',error=>{
      if (error.code==='ECONNREFUSED') trace('ECONNREFUSED')
    })
  }
  return connect.apply(this,args)
}
