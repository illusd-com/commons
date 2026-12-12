import type { Client } from '@libsql/client';

export type Realm = 'commons' | 'splinklez';

export type Env = {
  TURSO_DATABASE_URL?: string;
  TURSO_AUTH_TOKEN?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  AUTH_SECRET: string;
  BLOB_READ_WRITE_TOKEN?: string;
  ADMIN_EMAILS?: string;
  COMMONS_S2S_PUBLIC_KEY?: string;
  COMMONS_S2S_SECRET?: string;
  SPLINKLEZ_ASSERTION_KEY?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  COMMONS_MODERATION_URL?: string;
  FCM_SERVER_KEY?: string;
  APP_ORIGIN?: string;
};

export type Actor = {
  realm: Realm;
  identityId: string;
  admin: boolean;
  system: boolean;
  sessionId?: string;
  stepUpAt?: number | null;
};

export type AppDeps = {
  db: Client;
  env: Env;
  now?: () => number;
  fetchImpl?: typeof fetch;
};

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
  }
}
