import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import type { OpenShortPosition } from '../types';
import { upsertEnvVar } from '../utils/envFile';
import { logger } from '../utils/logger';

export interface AuthSessionProvider {
  getLoginURL(): string;
  hasAccessToken(): boolean;
  generateSession(
    requestToken: string,
    apiSecret: string
  ): Promise<{ accessToken: string; userName: string; userId: string }>;
}

export interface AuthServerOptions {
  port: number;
  host: string;
  callbackPath: string;
  apiSecret: string;
  envFilePath?: string;
  sessionProvider: AuthSessionProvider;
  getHealthStatus: () => {
    underlying: string;
    dryRun: boolean;
    tradingStartTimeIST: string;
    squareOffTimeIST: string;
    openPosition: OpenShortPosition | null;
  };
  onAuthenticated?: () => Promise<void>;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function sendHtml(res: ServerResponse, statusCode: number, title: string, bodyHtml: string): void {
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 560px; margin: 48px auto; padding: 0 20px; color: #111827; line-height: 1.5; }
    .card { border: 1px solid #e5e7eb; border-radius: 12px; padding: 24px; background: #f9fafb; }
    h1 { font-size: 1.25rem; margin: 0 0 12px; }
    code { background: #e5e7eb; padding: 2px 6px; border-radius: 4px; font-size: 0.9em; }
    a.btn { display: inline-block; margin-top: 12px; padding: 10px 16px; border-radius: 8px; background: #2563eb; color: #fff; text-decoration: none; font-weight: 600; }
  </style>
</head>
<body>
  <div class="card">
    ${bodyHtml}
  </div>
</body>
</html>`;
  res.writeHead(statusCode, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload, null, 2));
}

export function createAuthRequestHandler(
  options: AuthServerOptions
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const envFilePath = options.envFilePath ?? path.resolve(process.cwd(), '.env');

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = reqUrl.pathname;

    if (req.method !== 'GET') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }

    // 1-click redirect to Kite Connect login page
    if (pathname === '/login') {
      const loginUrl = options.sessionProvider.getLoginURL();
      res.writeHead(302, { Location: loginUrl });
      res.end();
      return;
    }

    // Health check endpoint (exposes non-secret operational state)
    if (pathname === '/health' || (pathname === '/' && !reqUrl.searchParams.has('request_token'))) {
      const status = options.getHealthStatus();
      sendJson(res, 200, {
        status: 'ok',
        authenticated: options.sessionProvider.hasAccessToken(),
        ...status
      });
      return;
    }

    // OAuth callback: matches configured AUTH_CALLBACK_PATH or '/' with ?request_token=...
    if (pathname === options.callbackPath || pathname === '/') {
      const kiteStatus = reqUrl.searchParams.get('status');
      const requestToken = reqUrl.searchParams.get('request_token')?.trim();

      if (kiteStatus && kiteStatus !== 'success') {
        sendHtml(
          res,
          400,
          'Kite Login Cancelled',
          `<h1>Kite Login Failed</h1>
           <p>Kite returned status: <code>${escapeHtml(kiteStatus)}</code>.</p>
           <a class="btn" href="/login">Try Again</a>`
        );
        return;
      }

      if (!requestToken) {
        sendHtml(
          res,
          400,
          'Missing request_token',
          `<h1>Missing request_token</h1>
           <p>Start the login flow from <code>/login</code>.</p>
           <a class="btn" href="/login">Login with Kite</a>`
        );
        return;
      }

      if (!options.apiSecret) {
        sendHtml(
          res,
          500,
          'Server Misconfigured',
          `<h1>Missing KITE_API_SECRET</h1>
           <p>Set <code>KITE_API_SECRET</code> in your <code>.env</code> file and restart the server.</p>`
        );
        return;
      }

      try {
        const session = await options.sessionProvider.generateSession(
          requestToken,
          options.apiSecret
        );
        const envUpdated = upsertEnvVar(envFilePath, 'KITE_ACCESS_TOKEN', session.accessToken);

        if (options.onAuthenticated) {
          await options.onAuthenticated();
        }

        logger.info('Authenticated Kite session via web callback', {
          userId: session.userId,
          userName: session.userName,
          envUpdated
        });

        sendHtml(
          res,
          200,
          'Kite Authenticated',
          `<h1>Authentication Successful</h1>
           <p>Signed in as <strong>${escapeHtml(session.userName)}</strong> (<code>${escapeHtml(session.userId)}</code>).</p>
           <p>The running algo has been updated for today${envUpdated ? ' and <code>.env</code> was saved' : ''}.</p>
           <a class="btn" href="/health">View Algo Status</a>`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logger.error('Web OAuth callback failed', { error: msg });
        sendHtml(
          res,
          500,
          'Authentication Error',
          `<h1>Session Generation Failed</h1>
           <p>${escapeHtml(msg)}</p>
           <a class="btn" href="/login">Try Again</a>`
        );
      }
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  };
}

export function startAuthServer(options: AuthServerOptions): Promise<http.Server> {
  const handleRequest = createAuthRequestHandler(options);

  const server = http.createServer((req, res) => {
    void handleRequest(req, res).catch((err) => {
      logger.error('Unhandled error in auth server', {
        error: err instanceof Error ? err.message : String(err)
      });
      if (!res.headersSent) {
        sendJson(res, 500, { error: 'Internal server error' });
      }
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, options.host, () => {
      server.removeListener('error', reject);
      resolve(server);
    });
  });
}
