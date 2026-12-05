import { createCsrfMiddleware, createMiddleware, createStart } from "@tanstack/react-start";

const WRITE = new Set(["POST", "PUT", "PATCH", "DELETE"]);

const csrf = createCsrfMiddleware({
  filter: ({ request }) => WRITE.has(request.method.toUpperCase()),
  allowRequestsWithoutOriginCheck: true,
  failureResponse: Response.json({ code: "forbidden_origin" }, { status: 403 }),
});

const rateLimit = createMiddleware().server(async ({ request, next }) => {
  const { rateClass, rateKey, rateLimiter, RATE_RULES } = await import("@/server/core/rateLimit");
  const cls = rateClass(request.method, new URL(request.url).pathname);
  if (!cls) return next();
  const { loadSettings } = await import("@/server/core/settings");
  const settings = loadSettings();
  const key = `${cls}:${rateKey(request, settings.webSecretKey, settings.webTrustProxy)}`;
  if (rateLimiter.take(key, RATE_RULES[cls])) return next();
  return Response.json({ code: "rate_limited", seconds: Math.round(RATE_RULES[cls].windowMs / 1000) }, { status: 429, headers: { "retry-after": String(Math.round(RATE_RULES[cls].windowMs / 1000)) } });
});

export const startInstance = createStart(() => ({
  requestMiddleware: [csrf, rateLimit],
}));
