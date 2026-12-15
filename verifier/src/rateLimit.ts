import type { NextFunction, Request, Response } from 'express';

export interface RateLimitOptions {
  windowMs: number;
  maxRequests: number;
  nowMs?: () => number;
  skipPaths?: string[];
}

interface Bucket {
  count: number;
  resetAt: number;
}

/**
 * Lightweight per-IP fixed-window rate limiter middleware for Express.
 * Skips `/health` by default so platform health checks are never throttled.
 */
export function createRateLimiter(options: RateLimitOptions) {
  const windowMs = Math.max(1_000, options.windowMs);
  const maxRequests = Math.max(1, options.maxRequests);
  const nowMs = options.nowMs ?? (() => Date.now());
  const skip = new Set(options.skipPaths ?? ['/health']);
  const buckets = new Map<string, Bucket>();

  return function rateLimitMiddleware(
    req: Request,
    res: Response,
    next: NextFunction,
  ): void {
    if (skip.has(req.path)) {
      next();
      return;
    }

    const now = nowMs();
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const existing = buckets.get(key);

    if (!existing || now >= existing.resetAt) {
      // Opportunistically prune expired entries if map grows large.
      if (buckets.size > 5_000) {
        for (const [k, b] of buckets) {
          if (now >= b.resetAt) buckets.delete(k);
        }
      }
      const nextBucket: Bucket = { count: 1, resetAt: now + windowMs };
      buckets.set(key, nextBucket);
      res.setHeader('RateLimit-Limit', String(maxRequests));
      res.setHeader('RateLimit-Remaining', String(maxRequests - 1));
      res.setHeader(
        'RateLimit-Reset',
        String(Math.ceil((nextBucket.resetAt - now) / 1000)),
      );
      next();
      return;
    }

    existing.count += 1;
    const remaining = Math.max(0, maxRequests - existing.count);
    res.setHeader('RateLimit-Limit', String(maxRequests));
    res.setHeader('RateLimit-Remaining', String(remaining));
    res.setHeader(
      'RateLimit-Reset',
      String(Math.ceil((existing.resetAt - now) / 1000)),
    );

    if (existing.count > maxRequests) {
      res.status(429).json({
        error: 'Too many requests. Please wait before trying again.',
      });
      return;
    }

    next();
  };
}
