import { defineConfig, type Plugin } from "vite";
import tailwind from "@tailwindcss/vite";
import type { AddressInfo } from "node:net";
import type { ServerResponse } from "node:http";

const rawAiPort = Number(process.env.AI_PORT ?? 3002);
const aiPort = Number.isInteger(rawAiPort) && rawAiPort > 0 && rawAiPort <= 65535 ? rawAiPort : 3002;
const aiHost = `127.0.0.1:${aiPort}`;
const aiOrigin = `http://${aiHost}`;
const aiRoutePattern = /^\/api\/ai(?:\/|\?|$)/;

function isLoopbackAddress(address: string | undefined): boolean {
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

function sendJson(res: ServerResponse, status: number, payload: Record<string, unknown>) {
  if (res.headersSent) return;
  res.statusCode = status;
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(payload));
}

function aiSameOriginGuard(): Plugin {
  return {
    name: "health-ai-same-origin-guard",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url || !aiRoutePattern.test(req.url)) return next();

        const addr = server.httpServer?.address();
        const port = addr && typeof addr === "object" ? (addr as AddressInfo).port : req.socket.localPort;
        const host = req.headers.host;
        const origin = req.headers.origin;
        const secFetchSite = req.headers["sec-fetch-site"];
        const allowedHosts = port ? [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`] : [];

        const loopback = isLoopbackAddress(req.socket.remoteAddress);
        const validHost = typeof host === "string" && allowedHosts.includes(host);
        const validOrigin = origin === undefined || origin === `http://${host}`;
        const crossSite = secFetchSite === "cross-site";

        if (!loopback || !validHost || !validOrigin || crossSite || req.method === "OPTIONS") {
          return sendJson(res, 403, { error: "local_only" });
        }

        next();
      });
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [tailwind(), aiSameOriginGuard()],
  server: {
    host: "127.0.0.1",
    proxy: {
      "/api/ai": {
        target: aiOrigin,
        changeOrigin: true,
        timeout: 180_000,
        proxyTimeout: 180_000,
        configure(proxy) {
          proxy.on("proxyReq", (proxyReq, req) => {
            proxyReq.setHeader("host", aiHost);
            if (req.headers.origin !== undefined) {
              proxyReq.setHeader("origin", aiOrigin);
            }
          });
          proxy.on("error", (_err, _req, res) => {
            if ("setHeader" in res && typeof res.setHeader === "function") {
              sendJson(res as ServerResponse, 503, {
                success: false,
                error: "ai_service_unreachable",
                message: "本地 Health AI 服务未启动或不可达，请运行 npm run dev:ai。",
              });
            }
          });
        },
      },
      "/api": "http://127.0.0.1:3001",
    },
  },
});
