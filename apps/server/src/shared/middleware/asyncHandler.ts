import type { NextFunction, Request, RequestHandler, Response } from "express";

// Express 5 types every route param as `string | string[]` because a `*splat` wildcard yields an
// array. This app only declares named `:param` segments (never a wildcard), which are always a single
// string, so handlers see them as `string`.
type RouteParams = Record<string, string>;
type AsyncRequestHandler = (req: Request<RouteParams>, res: Response, next: NextFunction) => Promise<unknown>;

export function asyncHandler(handler: AsyncRequestHandler): RequestHandler {
  return (req, res, next) => {
    handler(req as Request<RouteParams>, res, next).catch(next);
  };
}
