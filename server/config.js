import { existsSync } from 'node:fs';
if (existsSync('.env')) process.loadEnvFile('.env');
const env = process.env;
export const config = {
  host: env.HOST || '127.0.0.1',
  port: Number(env.PORT || 3000),
  engine: 'PostgreSQL',
  local: !(env.DATABASE_URL || env.DB_HOST),
  postgres: env.DATABASE_URL
    ? { connectionString: env.DATABASE_URL }
    : {
        host: env.DB_HOST || '127.0.0.1',
        port: Number(env.DB_PORT || (env.DB_HOST ? 5432 : 55438)),
        user: env.DB_HOST ? env.DB_USER || 'nexcent' : 'nexcent',
        database: env.DB_HOST ? env.DB_NAME || 'nexcent' : 'nexcent',
        password: env.DB_PASSWORD,
      },
};
