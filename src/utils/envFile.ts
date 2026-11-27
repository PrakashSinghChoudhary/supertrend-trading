import fs from 'node:fs';

/**
 * Updates `KEY=value` in an existing `.env` file, or appends it if missing.
 * Returns false if the target file does not exist.
 */
export function upsertEnvVar(filePath: string, key: string, value: string): boolean {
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
