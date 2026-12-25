import type { RequestListener } from "node:http";
import { fileURLToPath } from "node:url";
import { createServer as createVite } from "vite";
import { createGameServer, type GameServerOptions } from "./server.ts";

export async function createDevServer(options: GameServerOptions) {
  const pages = Promise.withResolvers<RequestListener>();
  const game = await createGameServer({ ...options, devMode: true, middleware: async (req, res) => (await pages.promise)(req, res) });
  const vite = (app: string, base: string) => createVite({
    root: fileURLToPath(new URL(`../../${app}`, import.meta.url)),
    base,
    server: { middlewareMode: true, hmr: { server: game.server, path: `/__hmr_${app}` } },
  });
  const [phone, screen] = await Promise.all([vite("phone", "/phone/"), vite("screen", "/")]);

  pages.resolve((req, res) => {
    const [, path = "/", query = ""] = /^([^?]*)(.*)$/.exec(req.url ?? "/") ?? [];
    if (path === "/phone") return void res.writeHead(302, { location: `/phone/${query}` }).end();
    if (path.startsWith("/phone/")) return phone.middlewares(req, res);
    if (path === "/table") req.url = `/table.html${query}`;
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
