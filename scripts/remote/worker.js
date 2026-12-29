// Forwards every request to the FreeRouter gateway on the Mac, through the tunnel.
// The Worker holds no secret. Dashboard login and /v1 client keys stay in FreeRouter.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const headers = new Headers(request.headers);
    headers.set('x-forwarded-host', url.host);
    headers.set('x-forwarded-proto', 'https');
    try {
      return await env.MAC.fetch(`http://127.0.0.1:${env.PORT}${url.pathname}${url.search}`, {
        method: request.method,
        headers,
        body: request.body,
        redirect: 'manual',
      });
    } catch {
      const offline = 'This Mac is not reachable. FreeRouter may be stopped, or the Mac may be asleep or offline.';
      const wantsPage = (request.headers.get('accept') || '').includes('text/html');
      return wantsPage
        ? new Response(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="15"><title>FreeRouter is offline</title><style>:root{color-scheme:light dark}body{font:17px/1.5 system-ui;margin:0;min-height:100dvh;display:grid;place-content:center;padding:24px;text-align:center}p{max-width:36ch;opacity:.75}</style><h1>FreeRouter is offline</h1><p>${offline} This page tries again every 15 seconds.</p></html>`, { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } })
        : Response.json({ error: { code: 'mac_offline', message: offline } }, { status: 503, headers: { 'cache-control': 'no-store' } });
    }
  },
};
