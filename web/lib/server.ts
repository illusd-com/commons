import { createApp } from './app';
import { openDatabase } from './db';
import { readEnv } from './env';

type App = ReturnType<typeof createApp>;

let app: App | null = null;

export function getApp(): App {
  if (!app) {
    const env = readEnv();
    if (!env.AUTH_SECRET) {
      throw new Error('AUTH_SECRET is required');
    }
    app = createApp({ db: openDatabase(env), env });
  }
  return app;
}
