import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";

import { parseSearch, stringifySearch } from "@/lib/search";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false } },
  });

  const router = createRouter({
    routeTree,
    context: { queryClient },
    parseSearch,
    stringifySearch,
    scrollRestoration: true,
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
  });

  const navigate = router.navigate.bind(router);
  router.navigate = ((opts: Parameters<typeof navigate>[0]) => {
    const target = (opts as { href?: string }).href;
    const samePage = opts.to === "." || (typeof target === "string" && target.split(/[?#]/)[0] === router.state.location.pathname);
    return navigate(samePage && opts.resetScroll === undefined ? { ...opts, resetScroll: false } : opts);
  }) as typeof router.navigate;

  setupRouterSsrQueryIntegration({ router, queryClient });
  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }}
