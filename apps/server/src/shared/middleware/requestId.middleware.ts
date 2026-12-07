import { randomUUID } from "node:crypto";

import type { NextFunction, Request, Response } from "express";

// Global `Express.Request` (merged into express's Request by @types/express), not a
// `declare module "express-serve-static-core"` augmentation: that package is only a transitive
// dependency under pnpm, so augmenting it by name stops resolving with @types/express 5.
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      id: string;
    }
  }
}

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const inbound = req.headers["x-request-id"];
  req.id = typeof inbound === "string" && inbound.length > 0 ? inbound : randomUUID();
  res.setHeader("X-Request-Id", req.id);
  next();
}
