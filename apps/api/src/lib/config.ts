function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set the ${name} environment variable`);
  return value;
}

export function loadConfig() {
  const appSecret = required('APP_SECRET');
  if (appSecret.length < 32) throw new Error('APP_SECRET must be at least 32 characters');
  return {
    databaseUrl: required('DATABASE_URL'),
    appSecret,
    secureCookies: process.env.INSECURE_COOKIES !== 'true',
    port: Number(process.env.PORT ?? 3000),
    webDir: process.env.WEB_DIR,
    exportDir: process.env.EXPORT_DIR,
    backupDir: process.env.BACKUP_DIR,
  };
}
export type Config = ReturnType<typeof loadConfig>;
export const CONFIG = Symbol('config');
