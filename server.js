const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

function loadDotEnv(envPath) {
  try {
    if (!fs.existsSync(envPath)) return;
    const content = fs.readFileSync(envPath, 'utf8');
    content.split(/\r?\n/).forEach((rawLine) => {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) return;
      const eqIdx = line.indexOf('=');
      if (eqIdx === -1) return;
      const key = line.slice(0, eqIdx).trim();
      if (!key || Object.prototype.hasOwnProperty.call(process.env, key)) return;
      let val = line.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      process.env[key] = val;
    });
  } catch (err) {
    console.warn('Warning: could not read .env file:', err.message);
  }
}

loadDotEnv(path.join(__dirname, '.env'));

const PORT = Number(process.env.PORT) || 3000;
const RAW_FREELLMAPI_URL = (process.env.FREELLMAPI_BASE_URL || 'http://127.0.0.1:31415/v1').trim();
const FREELLMAPI_ROOT = RAW_FREELLMAPI_URL.replace(/\/+$/, '').replace(/\/v1$/i, '');
const FREELLMAPI_BASE_URL = FREELLMAPI_ROOT + '/v1';
const FREELLMAPI_API_KEY = (process.env.FREELLMAPI_API_KEY || '').trim();

const FREEAI_BASE_URL = (process.env.FREEAI_BASE_URL || 'https://www.freeai.com/api/v1').trim().replace(/\/+$/, '');
const FREEAI_API_KEY = (process.env.FREEAI_API_KEY || '').trim();
const FREEAI_DEFAULT_MODEL = (process.env.FREEAI_DEFAULT_MODEL || 'auto/coding:free').trim();

const MAX_PROXY_BODY_BYTES = 5 * 1024 * 1024;
const PROXY_TIMEOUT_MS = 120000;

const ALLOWED_FREELLMAPI_ROUTES = {
  '/api/freellmapi/v1/models': { method: 'GET', upstreamPath: '/v1/models' },
  '/api/freellmapi/v1/chat/completions': { method: 'POST', upstreamPath: '/v1/chat/completions' },
  '/api/freellmapi/v1/responses': { method: 'POST', upstreamPath: '/v1/responses' },
  '/api/freellmapi/v1/messages': { method: 'POST', upstreamPath: '/v1/messages' },
  '/api/freellmapi/v1/embeddings': { method: 'POST', upstreamPath: '/v1/embeddings' }
};

const ALLOWED_FREEAI_ROUTES = {
  '/api/freeai/v1/models': { method: 'GET', upstreamPath: '/models' },
  '/api/freeai/v1/chat/completions': { method: 'POST', upstreamPath: '/chat/completions' }
};

const BLOCKED_STATIC_FILES = new Set(['server.js', 'package.json', 'package-lock.json']);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp'
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function handleUpstreamProxy(req, res, { baseUrl, apiKey, routeConfig, label, isAnthropicMessages = false }) {
  if (req.method !== routeConfig.method) {
    return sendJson(res, 405, {
      error: { message: `Method ${req.method} not allowed for ${req.url}`, type: 'method_not_allowed' }
    });
  }

  let upstreamUrl;
  try {
    upstreamUrl = new URL(baseUrl + routeConfig.upstreamPath);
  } catch (err) {
    return sendJson(res, 500, {
      error: { message: `Invalid ${label} base URL configuration`, type: 'config_error' }
    });
  }

  const upstreamHeaders = {
    Accept: 'application/json'
  };

  if (routeConfig.method === 'POST') {
    upstreamHeaders['Content-Type'] = req.headers['content-type'] || 'application/json';
  }

  const clientAuth = req.headers['authorization'];
  const clientApiKey = req.headers['x-api-key'];

  if (isAnthropicMessages) {
    upstreamHeaders['anthropic-version'] = req.headers['anthropic-version'] || '2023-06-01';
    if (clientApiKey) {
      upstreamHeaders['x-api-key'] = clientApiKey;
    } else if (clientAuth && /^Bearer\s+/i.test(clientAuth)) {
      upstreamHeaders['x-api-key'] = clientAuth.replace(/^Bearer\s+/i, '').trim();
    } else if (apiKey) {
      upstreamHeaders['x-api-key'] = apiKey;
    }
  } else {
    if (clientAuth) {
      upstreamHeaders['Authorization'] = clientAuth;
    } else if (clientApiKey) {
      upstreamHeaders['Authorization'] = `Bearer ${clientApiKey}`;
    } else if (apiKey) {
      upstreamHeaders['Authorization'] = `Bearer ${apiKey}`;
    }
  }

  const forwardRequest = (bodyBuffer) => {
    if (bodyBuffer && bodyBuffer.length > 0) {
      upstreamHeaders['Content-Length'] = bodyBuffer.length;
    }

    const transport = upstreamUrl.protocol === 'https:' ? https : http;
    const proxyReq = transport.request(
      {
        protocol: upstreamUrl.protocol,
        hostname: upstreamUrl.hostname,
        port: upstreamUrl.port || (upstreamUrl.protocol === 'https:' ? 443 : 80),
        path: upstreamUrl.pathname + upstreamUrl.search,
        method: routeConfig.method,
        headers: upstreamHeaders,
        timeout: PROXY_TIMEOUT_MS
      },
      (proxyRes) => {
        const resHeaders = {
          'Content-Type': proxyRes.headers['content-type'] || 'application/json; charset=utf-8',
          'Cache-Control': 'no-store'
        };
        res.writeHead(proxyRes.statusCode || 502, resHeaders);
        proxyRes.pipe(res);
      }
    );

    proxyReq.on('timeout', () => {
      proxyReq.destroy(new Error(`Upstream timeout after ${Math.round(PROXY_TIMEOUT_MS / 1000)}s`));
    });

    proxyReq.on('error', (err) => {
      if (!res.headersSent) {
        sendJson(res, 502, {
          error: {
            message: `Could not reach ${label} at ${baseUrl}: ${err.message}`,
            type: 'proxy_error'
          }
        });
      } else {
        res.end();
      }
    });

    if (bodyBuffer && bodyBuffer.length > 0) {
      proxyReq.write(bodyBuffer);
    }
    proxyReq.end();
  };

  if (routeConfig.method === 'GET') {
    return forwardRequest(null);
  }

  const chunks = [];
  let totalBytes = 0;
  let aborted = false;

  req.on('data', (chunk) => {
    if (aborted) return;
    totalBytes += chunk.length;
    if (totalBytes > MAX_PROXY_BODY_BYTES) {
      aborted = true;
      sendJson(res, 413, {
        error: { message: 'Request body exceeds 5 MB limit', type: 'payload_too_large' }
      });
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });

  req.on('end', () => {
    if (aborted) return;
    forwardRequest(Buffer.concat(chunks));
  });

  req.on('error', (err) => {
    if (aborted || res.headersSent) return;
    aborted = true;
    sendJson(res, 400, {
      error: { message: `Request read error: ${err.message}`, type: 'request_error' }
    });
  });
}

function isBlockedStaticPath(reqPath) {
  const segments = reqPath.split(/[\\/]+/).filter(Boolean);
  if (segments.some((seg) => seg.startsWith('.'))) return true;
  if (segments.length === 1 && BLOCKED_STATIC_FILES.has(segments[0].toLowerCase())) return true;
  return false;
}

const server = http.createServer((req, res) => {
  let reqPath;
  try {
    reqPath = decodeURIComponent((req.url || '/').split('?')[0]);
  } catch (err) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('400 Bad Request');
  }

  if (reqPath === '/api/freellmapi/config') {
    if (req.method !== 'GET') {
      return sendJson(res, 405, { error: { message: 'Method not allowed' } });
    }
    return sendJson(res, 200, {
      available: true,
      hasApiKey: Boolean(FREELLMAPI_API_KEY),
      baseUrl: FREELLMAPI_BASE_URL,
      endpoints: {
        chat: '/v1/chat/completions',
        responses: '/v1/responses',
        messages: '/v1/messages',
        embeddings: '/v1/embeddings',
        models: '/v1/models'
      }
    });
  }

  if (Object.prototype.hasOwnProperty.call(ALLOWED_FREELLMAPI_ROUTES, reqPath)) {
    const routeConfig = ALLOWED_FREELLMAPI_ROUTES[reqPath];
    return handleUpstreamProxy(req, res, {
      baseUrl: FREELLMAPI_ROOT,
      apiKey: FREELLMAPI_API_KEY,
      routeConfig,
      label: 'FreeLLMAPI',
      isAnthropicMessages: routeConfig.upstreamPath === '/v1/messages'
    });
  }

  if (reqPath.startsWith('/api/freellmapi/')) {
    return sendJson(res, 404, { error: { message: 'Unknown FreeLLMAPI proxy endpoint' } });
  }

  if (reqPath === '/api/freeai/config') {
    if (req.method !== 'GET') {
      return sendJson(res, 405, { error: { message: 'Method not allowed' } });
    }
    return sendJson(res, 200, {
      available: true,
      hasApiKey: Boolean(FREEAI_API_KEY),
      baseUrl: FREEAI_BASE_URL,
      defaultModel: FREEAI_DEFAULT_MODEL,
      endpoints: {
        chat: '/chat/completions',
        models: '/models'
      }
    });
  }

  if (Object.prototype.hasOwnProperty.call(ALLOWED_FREEAI_ROUTES, reqPath)) {
    return handleUpstreamProxy(req, res, {
      baseUrl: FREEAI_BASE_URL,
      apiKey: FREEAI_API_KEY,
      routeConfig: ALLOWED_FREEAI_ROUTES[reqPath],
      label: 'FreeAI',
      isAnthropicMessages: false
    });
  }

  if (reqPath.startsWith('/api/freeai/')) {
    return sendJson(res, 404, { error: { message: 'Unknown FreeAI proxy endpoint' } });
  }

  if (reqPath === '/' || reqPath === '') reqPath = '/index.html';

  if (isBlockedStaticPath(reqPath)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Forbidden');
  }

  const safePath = path.normalize(path.join(__dirname, reqPath));
  const rootPrefix = __dirname.endsWith(path.sep) ? __dirname : __dirname + path.sep;
  if (safePath !== __dirname && !safePath.startsWith(rootPrefix)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Forbidden');
  }

  fs.stat(safePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404 Not Found');
    }

    const ext = path.extname(safePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache'
    });

    fs.createReadStream(safePath).pipe(res);
  });
});

server.listen(PORT, () => {
  console.log(`GS Pointer PDF Generator is live at: http://localhost:${PORT}`);
  console.log(`FreeLLMAPI proxy ready -> ${FREELLMAPI_BASE_URL} (server key: ${FREELLMAPI_API_KEY ? 'configured' : 'not set'})`);
  console.log(`FreeAI proxy ready -> ${FREEAI_BASE_URL} (server key: ${FREEAI_API_KEY ? 'configured' : 'not set'}, default: ${FREEAI_DEFAULT_MODEL})`);
});
