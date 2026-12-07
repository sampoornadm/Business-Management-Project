import { defineConfig } from "prisma/config";

// Prisma 7 reads the connection URL from here, not from schema.prisma, and no longer loads .env
// itself: the root `db:*` scripts wrap every Prisma command in `dotenv -e .env`, and CI sets
// DATABASE_URL in the job env. `prisma generate` needs no database, so a missing URL (the Docker
// image's generate step) leaves the datasource out instead of failing config load.
const url = process.env.DATABASE_URL;

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations", seed: "tsx prisma/seed.ts" },
  ...(url ? { datasource: { url } } : {}),
});
