export const logger = {
  info(message: string, meta?: Record<string, unknown>): void {
    const line = meta ? `${message} ${JSON.stringify(meta)}` : message;
    console.log(`[${new Date().toISOString()}] [INFO] ${line}`);
  },
  warn(message: string, meta?: Record<string, unknown>): void {
    const line = meta ? `${message} ${JSON.stringify(meta)}` : message;
    console.warn(`[${new Date().toISOString()}] [WARN] ${line}`);
  },
  error(message: string, meta?: Record<string, unknown>): void {
    const line = meta ? `${message} ${JSON.stringify(meta)}` : message;
    console.error(`[${new Date().toISOString()}] [ERROR] ${line}`);
  }
};
