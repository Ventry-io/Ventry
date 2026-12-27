```bash
# Dev (HTTPS required — generate certs first time)
npm run certs:local:ca       # one-time: generates local CA + cert, trust certs/ventry-local-ca.pem. ONLY RUN WHEN DEV-SERVER FAILS DUE TO MISSING CERTS
npm run dev                  # https://local.dev:3443
npm run dev:ventry           # https://ventry.localhost:3443 (with matching auth env vars)

# Build / lint / format
npm run build
npm run lint                 # ESLint
npm run check                # Biome lint (no formatting)

# Tests
npm run test                 # vitest --run (all)
npm run test:watch
npx vitest --run src/__tests__/api/community-comments.test.ts   # single file

# Database
npm run db:migrate           # prisma migrate dev (via scripts/prisma-migrate-dev.mjs)
npm run db:backup
npm run db:restore -- ./backups/postgres/db_YYYYMMDD_HHMMSS.dump
```