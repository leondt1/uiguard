import { chromium } from "playwright";
import type { ProbeTargetResult } from "../schema/project.js";

/**
 * Probe a target URL (black-box or local dev server): verifies HTTP reachability,
 * extracts the rendered page title, and discovers same-origin navigation routes.
 */
export async function probeTargetUrl(
  rawUrl: string,
  options: { headers?: Record<string, string>; timeoutMs?: number } = {}
): Promise<ProbeTargetResult> {
  const start = Date.now();
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl.trim());
  } catch {
    return {
      reachable: false,
      targetUrl: rawUrl,
      latencyMs: Date.now() - start,
      discoveredRoutes: [],
      error: "Invalid URL format. Include http:// or https://",
    };
  }

  const normalizedOrigin = parsedUrl.origin;
  const timeoutMs = options.timeoutMs ?? 12_000;

  // Quick HTTP reachability check first
  let statusCode: number | undefined;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(timeoutMs, 6000));
    const res = await fetch(parsedUrl.toString(), {
      method: "GET",
      headers: options.headers,
      signal: controller.signal,
      redirect: "follow",
    });
    clearTimeout(timer);
    statusCode = res.status;
  } catch (err) {
    return {
      reachable: false,
      targetUrl: parsedUrl.toString(),
      latencyMs: Date.now() - start,
      discoveredRoutes: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }

  // Use headless Chrome to extract SPA title and internal links / data-nav routes
  let browser;
  try {
    browser = await chromium.launch({ channel: "chrome", headless: true });
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      extraHTTPHeaders: options.headers,
    });
    const page = await context.newPage();
    await page.goto(parsedUrl.toString(), {
      waitUntil: "networkidle",
      timeout: timeoutMs,
    });
    const title = await page.title();
    const extracted = await page.evaluate((origin: string) => {
      const routeSet = new Set<string>();
      routeSet.add(window.location.pathname || "/");

      // Anchor links on same origin
      for (const a of Array.from(document.querySelectorAll<HTMLAnchorElement>("a[href]"))) {
        try {
          const u = new URL(a.href, origin);
          if (u.origin === origin && u.pathname.startsWith("/")) {
            const p = u.pathname.replace(/\/+$/, "") || "/";
            if (!/\.(png|jpg|jpeg|svg|gif|css|js|ico|pdf|zip)$/i.test(p)) {
              routeSet.add(p);
            }
          }
        } catch {
          // ignore invalid href
        }
      }

      // Common SPA nav attributes (e.g. data-nav="dashboard", data-route="/tasks")
      for (const el of Array.from(
        document.querySelectorAll<HTMLElement>("[data-nav], [data-route]")
      )) {
        const val = el.getAttribute("data-route") || el.getAttribute("data-nav");
        if (val) {
          const normalized = val.startsWith("/") ? val : `/${val}`;
          routeSet.add(normalized);
        }
      }

      return Array.from(routeSet).slice(0, 15);
    }, normalizedOrigin);

    await context.close();
    return {
      reachable: true,
      targetUrl: parsedUrl.toString(),
      statusCode,
      title,
      latencyMs: Date.now() - start,
      discoveredRoutes: extracted.length > 0 ? extracted : ["/"],
    };
  } catch {
    // Fallback if Chrome inspection timed out while HTTP succeeded
    return {
      reachable: true,
      targetUrl: parsedUrl.toString(),
      statusCode,
      latencyMs: Date.now() - start,
      discoveredRoutes: [parsedUrl.pathname || "/"],
    };
  } finally {
    await browser?.close().catch(() => {});
  }
}
