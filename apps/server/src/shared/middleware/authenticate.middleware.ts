import type { NextFunction, Request, Response } from "express";

import { UnauthorizedError } from "../../core/errors/HttpErrors.js";
import { TokenService } from "../../modules/auth/token.service.js";

export interface AuthenticatedUser {
  id: string;
  roleId: string;
  roleName: string;
  businessId: string;
}

// Global `Express.Request` (merged into express's Request by @types/express), not a
// `declare module "express-serve-static-core"` augmentation: that package is only a transitive
// dependency under pnpm, so augmenting it by name stops resolving with @types/express 5.
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

const tokenService = new TokenService();

export function authenticateMiddleware(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    next(new UnauthorizedError("Missing access token"));
    return;
  }

  const token = header.slice("Bearer ".length);
  const payload = tokenService.verifyAccessToken(token);
  req.user = { id: payload.sub, roleId: payload.roleId, roleName: payload.roleName, businessId: payload.businessId };
  next();
}
