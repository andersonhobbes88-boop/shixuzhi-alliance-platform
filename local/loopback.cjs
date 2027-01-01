// Only loaded by the local QA server. Block outgoing connections, including SDK callbacks.
// Node preloader runs before any application modules are evaluated.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const net = require('node:net')
const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function(...args) {
  const arg = Array.isArray(args[0]) ? args[0][0] : args[0]
  const host = typeof arg === "object" ? arg.host : typeof args[1] === "string" ? args[1] : "localhost"
  if (host && !["::1","localhost","127.0.0.1"].includes(host)) throw new Error("Offline test environment")
  return connect.apply(this,args)
}
