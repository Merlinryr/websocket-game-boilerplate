import type { RequestListener } from "node:http";
import { fileURLToPath } from "node:url";
import { createServer as createVite } from "vite";
import { basePathOf } from "./network.ts";
import { createGameServer, type GameServerOptions } from "./server.ts";

export async function createDevServer(options: GameServerOptions) {
  const prefix = basePathOf(options);
  const pages = Promise.withResolvers<RequestListener>();
  const game = await createGameServer({ ...options, devMode: true, middleware: async (req, res) => (await pages.promise)(req, res) });
  const vite = (app: string, base: string) => createVite({
    root: fileURLToPath(new URL(`../../${app}`, import.meta.url)),
    base,
    server: { middlewareMode: true, hmr: { server: game.server, path: `${prefix}/__hmr_${app}` } },
  });
  const [phone, screen] = await Promise.all([vite("phone", `${prefix}/phone/`), vite("screen", `${prefix}/`)]);

  pages.resolve((req, res) => {
    const [, path = "/", query = ""] = /^([^?]*)(.*)$/.exec(req.url ?? "/") ?? [];
    if (prefix && (path === "/" || path === prefix)) {
      return void res.writeHead(302, { location: `${prefix}/${query}` }).end();
    }
    if (prefix && !path.startsWith(`${prefix}/`)) {
      return void res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("Not found");
    }
    const local = prefix ? path.slice(prefix.length) : path;
    if (local === "/phone") return void res.writeHead(302, { location: `${prefix}/phone/${query}` }).end();
    if (local.startsWith("/phone/")) return phone.middlewares(req, res);
    if (local === "/table") req.url = `${prefix}/table.html${query}`;
    screen.middlewares(req, res);
  });

  return {
    ...game,
    async close() {
      await Promise.all([phone.close(), screen.close()]);
      await game.close();
    },
  };
}
