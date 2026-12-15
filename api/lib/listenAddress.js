'use strict';
// Which address the API listens on (QA 56). LISTEN_HOST=127.0.0.1 keeps the port off the internet on a server where only nginx on the
// same machine reaches the API. Unset gives no address at all, exactly as before: every interface, which the Docker setup needs.
// server.js: app.listen(...listenArgs(PORT), onListening).
function listenArgs(port, env = process.env) {
  const host = String(env.LISTEN_HOST || '').trim();
  return host ? [port, host] : [port];
}

module.exports = { listenArgs };
