import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import manifest from "@/app/manifest";
import { BRAND_LOGO_SRC } from "@/components/BrandLogo";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readPngDimensions(relPath: string): { width: number; height: number } {
  const buf = fs.readFileSync(path.resolve(process.cwd(), relPath));
  expect(buf.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
  // IHDR chunk starts at byte 8 (4 length + 4 "IHDR"), width at 16, height at 20
  expect(buf.subarray(12, 16).toString("ascii")).toBe("IHDR");
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

describe("PWA Manifest, Safe Service Worker, Brand Icons & Mobile Responsive Components", () => {
  it("exports valid Maildock Web App Manifest pointing to high-res PNG PWA icons", () => {
    const m = manifest();
    expect(m.name).toBe("Maildock");
    expect(m.display).toBe("standalone");
    expect(m.theme_color).toBe("#2563eb");
    expect(m.start_url).toBe("/");
    expect(m.icons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          src: "/icons/icon-192.png",
          sizes: "192x192",
          type: "image/png",
          purpose: "any",
        }),
        expect.objectContaining({
          src: "/icons/icon-192.png",
          sizes: "192x192",
          type: "image/png",
          purpose: "maskable",
        }),
        expect.objectContaining({
          src: "/icons/icon-512.png",
          sizes: "512x512",
          type: "image/png",
          purpose: "any",
        }),
        expect.objectContaining({
          src: "/icons/icon-512.png",
          sizes: "512x512",
          type: "image/png",
          purpose: "maskable",
        }),
      ])
    );
  });

  it("ships complete, dimension-verified brand icon assets and wires BrandLogo & layout metadata consistently", () => {
    expect(readPngDimensions("src/app/icon.png")).toEqual({ width: 256, height: 256 });
    expect(readPngDimensions("src/app/apple-icon.png")).toEqual({ width: 180, height: 180 });
    expect(readPngDimensions("public/icons/icon-192.png")).toEqual({ width: 192, height: 192 });
    expect(readPngDimensions("public/icons/icon-512.png")).toEqual({ width: 512, height: 512 });
    expect(readPngDimensions("public/icons/brand-logo.png")).toEqual({ width: 192, height: 192 });
    expect(readPngDimensions("docs/assets/maildock-icon.png")).toEqual({ width: 256, height: 256 });

    // Legacy SVG app icon should be removed so browsers do not override the custom PNG brand icon
    expect(fs.existsSync(path.resolve(process.cwd(), "src/app/icon.svg"))).toBe(false);

    // Verify real multi-resolution ICO (16x16, 32x32, 48x48)
    const ico = fs.readFileSync(path.resolve(process.cwd(), "src/app/favicon.ico"));
    expect(ico.readUInt16LE(0)).toBe(0); // reserved
    expect(ico.readUInt16LE(2)).toBe(1); // type = ICO
    const count = ico.readUInt16LE(4);
    expect(count).toBe(3);
    const sizes: number[] = [];
    for (let i = 0; i < count; i++) {
      const entryOffset = 6 + i * 16;
      const w = ico.readUInt8(entryOffset);
      const h = ico.readUInt8(entryOffset + 1);
      expect(w).toBe(h);
      sizes.push(w);
    }
    expect(sizes.sort((a, b) => a - b)).toEqual([16, 32, 48]);

    // Verify BrandLogo points to existing public asset and keeps crisp hairline border for light/dark themes
    expect(BRAND_LOGO_SRC).toBe("/icons/brand-logo.png");
    expect(
      fs.existsSync(path.resolve(process.cwd(), "public", BRAND_LOGO_SRC.replace(/^\//, "")))
    ).toBe(true);
    const brandLogoSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/BrandLogo.tsx"),
      "utf8"
    );
    expect(brandLogoSrc).toContain('data-brand-logo="true"');
    expect(brandLogoSrc).toContain("rounded-[22%]");
    expect(brandLogoSrc).toContain("border-black/10");
    expect(brandLogoSrc).toContain("dark:border-white/15");

    // Verify layout metadata icons point to new favicon, icon.png, and apple-icon.png
    const layoutSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/layout.tsx"),
      "utf8"
    );
    expect(layoutSrc).toContain("/favicon.ico");
    expect(layoutSrc).toContain("/icon.png");
    expect(layoutSrc).toContain("/apple-icon.png");
  });

  it("enforces strict static-shell-only caching in public/sw.js and leaves /api/*, HTML, and cookie requests network-only", async () => {
    const swCode = fs.readFileSync(path.resolve(process.cwd(), "public/sw.js"), "utf8");

    const listeners = new Map<string, (event: unknown) => void>();
    const cachePutCalls: Array<{ cacheName: string; key: string }> = [];
    const cacheStore = new Map<string, Map<string, Response>>();

    const cachesMock = {
      async open(name: string) {
        if (!cacheStore.has(name)) cacheStore.set(name, new Map());
        const map = cacheStore.get(name)!;
        return {
          async match(key: string) {
            return map.get(key) ?? undefined;
          },
          async put(key: string, res: Response) {
            cachePutCalls.push({ cacheName: name, key });
            map.set(key, res);
          },
        };
      },
      async keys() {
        return Array.from(cacheStore.keys());
      },
      async delete(name: string) {
        return cacheStore.delete(name);
      },
    };

    const pngPaths = new Set([
      "/icon.png",
      "/apple-icon.png",
      "/icons/icon-192.png",
      "/icons/icon-512.png",
      "/icons/brand-logo.png",
    ]);

    const fetchMock = async (req: Request) => {
      const u = new URL(req.url);
      if (pngPaths.has(u.pathname)) {
        const res = new Response(`png:${u.pathname}`, {
          status: 200,
          headers: { "content-type": "image/png" },
        });
        Object.defineProperty(res, "type", { value: "basic" });
        return res;
      }
      if (u.pathname === "/manifest.webmanifest") {
        const res = new Response('{"name":"Maildock"}', {
          status: 200,
          headers: { "content-type": "application/manifest+json" },
        });
        Object.defineProperty(res, "type", { value: "basic" });
        return res;
      }
      return new Response("sensitive-api-data", { status: 200 });
    };

    const selfMock = {
      location: { origin: "https://mail.example.com" },
      addEventListener(type: string, cb: (event: unknown) => void) {
        listeners.set(type, cb);
      },
      skipWaiting: async () => undefined,
      clients: { claim: async () => undefined },
    };

    // Wrap Request to support relative paths in Node VM
    class MockRequest extends Request {
      constructor(input: RequestInfo | URL, init?: RequestInit) {
        const resolved =
          typeof input === "string" && input.startsWith("/")
            ? `https://mail.example.com${input}`
            : input;
        super(resolved, init);
      }
    }

    vm.runInNewContext(swCode, {
      self: selfMock,
      caches: cachesMock,
      fetch: fetchMock,
      Request: MockRequest,
      URL,
      Set,
      Promise,
    });

    // 1. Install caches ONLY allowlisted static shell PNG icons and /manifest.webmanifest
    const installHandler = listeners.get("install");
    expect(installHandler).toBeDefined();
    let installPromise: Promise<unknown> = Promise.resolve();
    installHandler!({
      waitUntil(p: Promise<unknown>) {
        installPromise = p;
      },
    });
    await installPromise;

    expect(cachePutCalls.map((c) => c.key).sort()).toEqual([
      "/apple-icon.png",
      "/icon.png",
      "/icons/brand-logo.png",
      "/icons/icon-192.png",
      "/icons/icon-512.png",
      "/manifest.webmanifest",
    ]);

    // 2. Fetch handler: /api/*, HTML navigations, query-string variants, POST, and cookie-bearing requests MUST NOT call respondWith or cache
    const fetchHandler = listeners.get("fetch");
    expect(fetchHandler).toBeDefined();

    const makeFetchEvent = (
      url: string,
      opts: { method?: string; mode?: RequestMode; destination?: string; headers?: Record<string, string> } = {}
    ) => {
      let responded = false;
      let responsePromise: Promise<Response> | null = null;
      const req = new MockRequest(url, {
        method: opts.method ?? "GET",
        headers: opts.headers,
      });
      if (opts.mode) {
        Object.defineProperty(req, "mode", { value: opts.mode });
      }
      if (opts.destination) {
        Object.defineProperty(req, "destination", { value: opts.destination });
      }
      return {
        request: req,
        wasIntercepted: () => responded,
        getResponse: () => responsePromise,
        respondWith(p: Promise<Response>) {
          responded = true;
          responsePromise = p;
        },
      };
    };

    const putCountBefore = cachePutCalls.length;

    const networkOnlyRequests = [
      makeFetchEvent("https://mail.example.com/api/messages"),
      makeFetchEvent("https://mail.example.com/api/messages/123/bill"),
      makeFetchEvent("https://mail.example.com/api/accounts"),
      makeFetchEvent("https://mail.example.com/", { mode: "navigate", destination: "document" }),
      makeFetchEvent("https://mail.example.com/login", { mode: "navigate", destination: "document" }),
      makeFetchEvent("https://mail.example.com/icon.png?v=1"),
      makeFetchEvent("https://mail.example.com/icons/brand-logo.png?v=1"),
      makeFetchEvent("https://mail.example.com/manifest.webmanifest?token=abc"),
      makeFetchEvent("https://mail.example.com/icon.png", {
        headers: { cookie: "maildock_session=secret" },
      }),
      makeFetchEvent("https://mail.example.com/icon.png", { method: "POST" }),
      makeFetchEvent("https://evil.example.com/icon.png"),
    ];

    for (const evt of networkOnlyRequests) {
      fetchHandler!(evt);
      expect(evt.wasIntercepted()).toBe(false);
    }
    expect(cachePutCalls.length).toBe(putCountBefore);

    // 3. Static shell icon & manifest GET without cookies/query ARE served from allowlisted shell cache
    const iconEvt = makeFetchEvent("https://mail.example.com/icon.png");
    fetchHandler!(iconEvt);
    expect(iconEvt.wasIntercepted()).toBe(true);
    const iconRes = await iconEvt.getResponse()!;
    expect(await iconRes.text()).toBe("png:/icon.png");

    const logoEvt = makeFetchEvent("https://mail.example.com/icons/brand-logo.png");
    fetchHandler!(logoEvt);
    expect(logoEvt.wasIntercepted()).toBe(true);
    const logoRes = await logoEvt.getResponse()!;
    expect(await logoRes.text()).toBe("png:/icons/brand-logo.png");

    const manifestEvt = makeFetchEvent("https://mail.example.com/manifest.webmanifest");
    fetchHandler!(manifestEvt);
    expect(manifestEvt.wasIntercepted()).toBe(true);
    const manifestRes = await manifestEvt.getResponse()!;
    expect(await manifestRes.text()).toBe('{"name":"Maildock"}');
  });

  it("refuses to cache redirected or wrong-Content-Type responses for static shell paths in public/sw.js", async () => {
    const swCode = fs.readFileSync(path.resolve(process.cwd(), "public/sw.js"), "utf8");
    const listeners = new Map<string, (event: unknown) => void>();
    const cachePutCalls: string[] = [];

    const cachesMock = {
      async open() {
        return {
          async match() {
            return undefined;
          },
          async put(key: string) {
            cachePutCalls.push(key);
          },
        };
      },
      async keys() {
        return [];
      },
      async delete() {
        return true;
      },
    };

    let mode: "redirected" | "wrong-mime" = "redirected";
    const fetchMock = async (req: Request) => {
      const u = new URL(req.url);
      if (mode === "redirected") {
        const res = new Response("binary-png", {
          status: 200,
          headers: {
            "content-type":
              u.pathname === "/manifest.webmanifest" ? "application/manifest+json" : "image/png",
          },
        });
        Object.defineProperty(res, "type", { value: "basic" });
        Object.defineProperty(res, "redirected", { value: true });
        return res;
      }
      const res = new Response("<html>login</html>", {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
      Object.defineProperty(res, "type", { value: "basic" });
      return res;
    };

    class MockRequest extends Request {
      constructor(input: RequestInfo | URL, init?: RequestInit) {
        const resolved =
          typeof input === "string" && input.startsWith("/")
            ? `https://mail.example.com${input}`
            : input;
        super(resolved, init);
      }
    }

    vm.runInNewContext(swCode, {
      self: {
        location: { origin: "https://mail.example.com" },
        addEventListener(type: string, cb: (event: unknown) => void) {
          listeners.set(type, cb);
        },
        skipWaiting: async () => undefined,
        clients: { claim: async () => undefined },
      },
      caches: cachesMock,
      fetch: fetchMock,
      Request: MockRequest,
      URL,
      Set,
      Promise,
    });

    const installHandler = listeners.get("install")!;
    let p: Promise<unknown> = Promise.resolve();
    installHandler({
      waitUntil(prom: Promise<unknown>) {
        p = prom;
      },
    });
    await p;
    expect(cachePutCalls).toEqual([]);

    mode = "wrong-mime";
    const fetchHandler = listeners.get("fetch")!;
    for (const pth of ["/icon.png", "/icons/brand-logo.png", "/manifest.webmanifest"]) {
      let respProm: Promise<Response> | null = null;
      fetchHandler({
        request: new MockRequest(`https://mail.example.com${pth}`),
        respondWith(rp: Promise<Response>) {
          respProm = rp;
        },
      });
      await respProm!;
    }
    expect(cachePutCalls).toEqual([]);
  });

  it("includes responsive mobile components, iOS safe-area support, and safe BillSyncBanner UX", () => {
    const bottomBarSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/MobileBottomBar.tsx"),
      "utf8"
    );
    expect(bottomBarSrc).toContain("env(safe-area-inset-bottom)");
    expect(bottomBarSrc).toContain("md:hidden");
    expect(bottomBarSrc).toContain("min-h-[44px]");
    expect(bottomBarSrc).toContain('tr("mobile.bottomNavAria")');
    expect(bottomBarSrc).not.toContain('"Mobile Navigation"');

    const drawerSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/MobileDrawer.tsx"),
      "utf8"
    );
    expect(drawerSrc).toContain("md-glass-sidebar");
    expect(drawerSrc).not.toContain("backdrop-blur");
    expect(drawerSrc).toContain("lg:hidden");
    expect(drawerSrc).toContain("env(safe-area-inset-bottom)");

    const readerSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/MessageReaderPane.tsx"),
      "utf8"
    );
    expect(readerSrc).toContain("reader.backToList");
    expect(readerSrc).toContain("<BillSyncBanner");
    expect(readerSrc).toContain('sandbox="allow-popups allow-popups-to-escape-sandbox"');
    expect(readerSrc).not.toContain("allow-same-origin");
    expect(readerSrc).not.toContain("allow-scripts");

    const billBannerSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/BillSyncBanner.tsx"),
      "utf8"
    );
    expect(billBannerSrc).toContain("bill.exportJson");
    expect(billBannerSrc).toContain("bill.exportCsv");
    expect(billBannerSrc).toContain("bill.syncButton");
    expect(billBannerSrc).toContain("confirm: true");
    expect(billBannerSrc).toContain("pushingIds");
    expect(billBannerSrc).toContain("pushedIds");
    expect(billBannerSrc).toContain("pushErrors");

    const layoutSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/layout.tsx"),
      "utf8"
    );
    expect(layoutSrc).toContain("viewportFit");
    expect(layoutSrc).toContain("<PwaRegistrar");
  });
});
