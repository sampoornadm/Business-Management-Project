import { PrismaPg } from "@prisma/adapter-pg";

import { PrismaClient } from "../generated/client/index.js";

export * from "../generated/client/index.js";

declare global {
   
  var __bmpPrismaClient: PrismaClient | undefined;
}

function createPrismaClient(): PrismaClient {
  // Prisma 7 talks to Postgres through a driver adapter (node-postgres) instead of its Rust engine.
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
    log:
      process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });
}

// Reuse a single client across hot-reloads in dev to avoid exhausting the
// Postgres connection pool; each Node process still gets exactly one client.
export const prisma: PrismaClient = globalThis.__bmpPrismaClient ?? createPrismaClient();

if (process.env.NODE_ENV === "development") {
  globalThis.__bmpPrismaClient = prisma;
}
