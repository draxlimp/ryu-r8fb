export default async function handler(req, res) {
  const base = String(process.env.RYU_BACKEND_URL || '').trim().replace(/\/$/, '');
  const parts = Array.isArray(req.query.path) ? req.query.path : [req.query.path].filter(Boolean);
  const path = parts.join('/');

  res.setHeader('cache-control', 'no-store, no-cache, must-revalidate');
  res.setHeader('x-ryu-proxy', 'vercel');

  if (path === '_proxy-status') {
    return res.status(base ? 200 : 503).json({ ok: Boolean(base), configured: Boolean(base) });
  }

  if (!base) {
    return res.status(503).json({
      error: 'Backend não configurado. Defina RYU_BACKEND_URL nas variáveis de ambiente da Vercel e faça um novo deploy.'
    });
  }

  try {
    const baseUrl = new URL(base);
    const host = String(req.headers.host || '');
    if (host && baseUrl.host === host) {
      return res.status(500).json({ error: 'RYU_BACKEND_URL não pode apontar para o próprio domínio da Vercel.' });
    }

    const upstreamUrl = new URL(`/api/${path}`, baseUrl).toString();
    const headers = {
      'content-type': req.headers['content-type'] || 'application/json',
      'accept': 'application/json'
    };
    const init = { method: req.method, headers, redirect: 'manual' };
    if (!['GET', 'HEAD'].includes(req.method || 'GET')) {
      init.body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    init.signal = controller.signal;
    let upstream;
    try { upstream = await fetch(upstreamUrl, init); } finally { clearTimeout(timer); }
    const text = await upstream.text();
    const contentType = upstream.headers.get('content-type') || 'application/json; charset=utf-8';
    res.status(upstream.status);
    res.setHeader('content-type', contentType);
    return res.send(text);
  } catch (error) {
    const timeout = error?.name === 'AbortError';
    return res.status(timeout ? 504 : 502).json({
      error: timeout ? 'O backend demorou demais para responder.' : 'Falha ao conectar ao backend persistente do RYU TOOLS.'
    });
  }
}

export const config = { maxDuration: 30 };
