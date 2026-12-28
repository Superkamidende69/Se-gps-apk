const atlasHome = new URL(self.registration.scope);
const atlasIndex = new URL('index.html', atlasHome);

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.mode !== 'navigate') return;

  const url = new URL(request.url);
  if (url.origin !== atlasHome.origin ||
      (url.pathname !== atlasHome.pathname && url.pathname !== atlasIndex.pathname)) return;

  // Live data and sign-in always use the Atlas server.
  event.respondWith(fetch(request).catch(() => new Response(`<!doctype html>
    <html lang="en">
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Spatial Atlas is offline</title>
    <style>
      body { margin: 3rem auto; padding: 0 1.25rem; max-width: 30rem; background: #080d15;
        color: #e7eef5; font: 1rem/1.5 system-ui; }
      a { color: #80dfd5; }
    </style>
    <h1>Spatial Atlas is offline</h1>
    <p>Connect to the network that can reach your Atlas server and make sure the server is running.</p>
    <p><a href="./">Try again</a></p>
    </html>`, {
      status: 503,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
    })));
});
