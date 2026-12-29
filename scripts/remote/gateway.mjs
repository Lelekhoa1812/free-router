import http from 'node:http';

const HOP = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailers', 'transfer-encoding', 'upgrade']);

function copyHeaders(source) {
  const headers = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined || HOP.has(key)) continue;
    headers[key] = value;
  }
  return headers;
}

/** Loopback-only front door. The tunnel Worker is the only caller that should set x-forwarded-host. */
export function createGateway({ publicHost, appPort }) {
  return http.createServer((req, res) => {
    if (req.headers['x-forwarded-host'] !== publicHost) {
      res.writeHead(421, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ error: { code: 'wrong_address', message: 'This address does not lead to FreeRouter.' } }));
      return;
    }
    const headers = copyHeaders(req.headers);
    headers.host = `127.0.0.1:${appPort}`;
    const upstream = http.request({
      hostname: '127.0.0.1',
      port: appPort,
      path: req.url,
      method: req.method,
      headers,
    }, (answer) => {
      res.writeHead(answer.statusCode ?? 502, copyHeaders(answer.headers));
      answer.pipe(res);
    });
    upstream.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify({ error: { code: 'app_offline', message: 'FreeRouter is not listening on this Mac.' } }));
      } else res.destroy();
    });
    req.pipe(upstream);
  });
}
