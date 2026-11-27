import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { KiteConnect } from 'kiteconnect';

function upsertEnvVar(filePath: string, key: string, value: string): boolean {
  if (!fs.existsSync(filePath)) return false;
  const content = fs.readFileSync(filePath, 'utf8');
  const line = `${key}=${value}`;
  const regex = new RegExp(`^${key}=.*$`, 'm');
  const updated = regex.test(content)
    ? content.replace(regex, line)
    : `${content.replace(/\s*$/, '')}\n${line}\n`;
  fs.writeFileSync(filePath, updated, 'utf8');
  return true;
}

async function main(): Promise<void> {
  const apiKey = process.env.KITE_API_KEY?.trim();
  const apiSecret = process.env.KITE_API_SECRET?.trim();
  const requestToken = process.argv[2]?.trim();

  if (!apiKey) {
    console.error('Missing KITE_API_KEY in environment or .env');
    process.exit(1);
  }

  const kc = new KiteConnect({ api_key: apiKey });

  if (!requestToken) {
    console.log('1. Open the following Kite login URL in your browser:');
    console.log(kc.getLoginURL());
    console.log('\n2. After login, copy `request_token` from the redirect URL and run:');
    console.log('   npm run auth -- <REQUEST_TOKEN>');
    return;
  }

  if (!apiSecret) {
    console.error('Missing KITE_API_SECRET in environment or .env');
    process.exit(1);
  }

  const session = await kc.generateSession(requestToken, apiSecret);
  console.log('Session generated successfully!');
  console.log(`User: ${session.user_name} (${session.user_id})`);

  const envPath = path.resolve(process.cwd(), '.env');
  if (upsertEnvVar(envPath, 'KITE_ACCESS_TOKEN', session.access_token)) {
    console.log(`Updated KITE_ACCESS_TOKEN in ${envPath}`);
  } else {
    console.log('\nAdd this to your .env file:');
    console.log(`KITE_ACCESS_TOKEN=${session.access_token}`);
  }
}

main().catch((err) => {
  console.error('Auth failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
