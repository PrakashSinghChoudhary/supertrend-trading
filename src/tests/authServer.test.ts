import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createAuthRequestHandler, type AuthSessionProvider } from '../server/authServer';

interface RecordedResponse {
  statusCode: number;
  headers: Record<string, string | string[]>;
  body: string;
}

async function invokeHandler(
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>,
  method: string,
  url: string
): Promise<RecordedResponse> {
  const result: RecordedResponse = { statusCode: 200, headers: {}, body: '' };
  const req = { method, url, headers: { host: 'localhost:3000' } } as IncomingMessage;
  const resObj = {
    headersSent: false,
    writeHead(statusCode: number, headers?: Record<string, string | string[]>) {
      result.statusCode = statusCode;
      if (headers) {
        for (const [k, v] of Object.entries(headers)) {
          result.headers[k.toLowerCase()] = v;
        }
      }
      resObj.headersSent = true;
      return resObj;
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) {
        result.body += chunk.toString();
      }
      return resObj;
    }
  };
  const res = resObj as unknown as ServerResponse;

  await handler(req, res);
  return result;
}

test('auth server handles /login redirect, /callback token exchange + .env update, and /health', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'supertrend-auth-'));
  const envPath = path.join(tmpDir, '.env');
  fs.writeFileSync(envPath, 'KITE_API_KEY=key123\nKITE_ACCESS_TOKEN=old_token\n', 'utf8');

  let activeToken = '';
  let onAuthenticatedCount = 0;

  const sessionProvider: AuthSessionProvider = {
    getLoginURL: () => 'https://kite.zerodha.com/connect/login?v=3&api_key=key123',
    hasAccessToken: () => activeToken.length > 0,
    generateSession: async (requestToken, apiSecret) => {
      assert.equal(requestToken, 'req_tok_abc');
      assert.equal(apiSecret, 'secret_xyz');
      activeToken = 'fresh_daily_token';
      return {
        accessToken: activeToken,
        userName: 'Prakash',
        userId: 'AB1234'
      };
    }
  };

  const handler = createAuthRequestHandler({
    port: 3000,
    host: '127.0.0.1',
    callbackPath: '/callback',
    apiSecret: 'secret_xyz',
    envFilePath: envPath,
    sessionProvider,
    getHealthStatus: () => ({
      underlying: 'NIFTY',
      dryRun: true,
      tradingStartTimeIST: '09:15',
      squareOffTimeIST: '14:00',
      openPosition: null
    }),
    onAuthenticated: async () => {
      onAuthenticatedCount++;
    }
  });

  try {
    // 1. Health before login -> authenticated: false
    const healthBefore = await invokeHandler(handler, 'GET', '/health');
    assert.equal(healthBefore.statusCode, 200);
    const healthBeforeJson = JSON.parse(healthBefore.body) as {
      authenticated: boolean;
      underlying: string;
    };
    assert.equal(healthBeforeJson.authenticated, false);
    assert.equal(healthBeforeJson.underlying, 'NIFTY');

    // 2. /login redirects to Kite login URL
    const loginRes = await invokeHandler(handler, 'GET', '/login');
    assert.equal(loginRes.statusCode, 302);
    assert.equal(
      loginRes.headers.location,
      'https://kite.zerodha.com/connect/login?v=3&api_key=key123'
    );

    // 3. /callback exchanges request_token, updates .env, and triggers onAuthenticated
    const cbRes = await invokeHandler(
      handler,
      'GET',
      '/callback?status=success&request_token=req_tok_abc'
    );
    assert.equal(cbRes.statusCode, 200);
    assert.match(cbRes.body, /Authentication Successful/);
    assert.match(cbRes.body, /AB1234/);
    assert.equal(onAuthenticatedCount, 1);

    const updatedEnv = fs.readFileSync(envPath, 'utf8');
    assert.match(updatedEnv, /^KITE_ACCESS_TOKEN=fresh_daily_token$/m);

    // 4. Health after login -> authenticated: true
    const healthAfter = await invokeHandler(handler, 'GET', '/health');
    const healthAfterJson = JSON.parse(healthAfter.body) as { authenticated: boolean };
    assert.equal(healthAfterJson.authenticated, true);

    // 5. Missing request_token returns 400 HTML
    const badCb = await invokeHandler(handler, 'GET', '/callback');
    assert.equal(badCb.statusCode, 400);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
