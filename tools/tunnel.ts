import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { createDevServer } from "../apps/server/src/devServer.ts";
import { normalizeBasePath } from "../apps/server/src/network.ts";
import { createGameServer } from "../apps/server/src/server.ts";

export type TunnelConfig = {
  mode: "token" | "named" | "quick";
  domain: string;
  route: string;
  port: number;
  dev: boolean;
  tunnel?: string;
  token?: string;
  help: boolean;
};

const QUICK_URL = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;
const HELP = `Usage: pnpm tunnel [options]

Options:
  --route <path>    Subroute path (default: /play for named/token, empty for quick; env: CF_ROUTE)
  --domain <host>   Domain for persistent URLs (default: merlinroyer.com; env: CF_DOMAIN)
  --tunnel <name>   Named cloudflared tunnel to run (env: CF_TUNNEL)
  --token <token>   Cloudflare Tunnel token (env: CF_TUNNEL_TOKEN)
  --quick           Force a temporary trycloudflare.com URL
  --dev             Run Vite dev server instead of built dist/
  --port <port>     Local port (default: 3000; env: PORT)
  -h, --help        Show this help`;

/** Editors opened before the token was saved do not pass it on, so read the Windows user variable itself. */
export function withSavedToken(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  if (env.CF_TUNNEL_TOKEN || process.platform !== "win32") return env;
  try {
    const out = execFileSync("reg", ["query", "HKCU\\Environment", "/v", "CF_TUNNEL_TOKEN"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return { ...env, CF_TUNNEL_TOKEN: /REG_\w+\s+(\S+)/.exec(out)?.[1] };
  } catch {
    return env;
  }
}

export function parseTunnelArgs(argv: string[], env: NodeJS.ProcessEnv = process.env): TunnelConfig {
  const { values } = parseArgs({
    args: argv,
    allowPositionals: false,
    options: {
      route: { type: "string" },
      domain: { type: "string" },
      tunnel: { type: "string" },
      token: { type: "string" },
      quick: { type: "boolean", default: false },
      dev: { type: "boolean", default: false },
      port: { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  const token = values.token ?? env.CF_TUNNEL_TOKEN;
  const tunnel = values.tunnel ?? env.CF_TUNNEL;
  const mode = values.quick ? "quick" : token ? "token" : tunnel ? "named" : "quick";
  const rawRoute = values.route ?? env.CF_ROUTE ?? (mode === "quick" ? "" : "/play");
  const port = Number(values.port ?? env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid port "${values.port ?? env.PORT}"`);
  }
  return {
    mode,
    domain: (values.domain ?? env.CF_DOMAIN ?? "merlinroyer.com").replace(/^https?:\/\//i, "").replace(/\/+$/, ""),
    route: normalizeBasePath(rawRoute),
    port,
    dev: values.dev,
    ...(tunnel && { tunnel }),
    ...(token && { token }),
    help: values.help,
  };
}

export function buildCloudflaredArgs(config: TunnelConfig, port: number): string[] {
  if (config.mode === "token") return ["tunnel", "run", "--token", config.token!];
  if (config.mode === "named") return ["tunnel", "run", config.tunnel!];
  return ["tunnel", "--url", `http://127.0.0.1:${port}`];
}

export function extractQuickUrl(chunk: string): string | undefined {
  return QUICK_URL.exec(chunk)?.[0];
}

function spawnCloudflared(args: string[]): ChildProcess {
  const child = spawn("cloudflared", args, { stdio: ["ignore", "pipe", "pipe"] });
  child.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") {
      console.error("cloudflared is not installed. Install it via `winget install Cloudflare.cloudflared` or https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/.");
    } else {
      console.error(`cloudflared error: ${error.message}`);
    }
    process.exitCode = 1;
  });
  return child;
}

async function waitForQuickUrl(child: ChildProcess, timeoutMs = 15_000): Promise<string> {
  return new Promise((resolve, reject) => {
    let buffer = "";
    const timer = setTimeout(() => reject(new Error("Timed out waiting for trycloudflare.com URL")), timeoutMs);
    const onData = (data: Buffer) => {
      const text = data.toString("utf8");
      buffer += text;
      const found = extractQuickUrl(buffer);
      if (!found) return;
      clearTimeout(timer);
      child.stderr?.off("data", onData);
      child.stdout?.off("data", onData);
      resolve(found);
    };
    child.stderr?.on("data", onData);
    child.stdout?.on("data", onData);
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`cloudflared exited before printing a URL (code ${code ?? "null"})`));
    });
  });
}

async function main() {
  const config = parseTunnelArgs(process.argv.slice(2), withSavedToken());
  if (config.help) {
    console.log(HELP);
    return;
  }
  if (!config.dev) {
    const screenHtml = fileURLToPath(new URL("../apps/screen/dist/index.html", import.meta.url));
    const phoneHtml = fileURLToPath(new URL("../apps/phone/dist/index.html", import.meta.url));
    if (!existsSync(screenHtml) || !existsSync(phoneHtml)) {
      console.error("Run pnpm build first (or pass --dev).");
      process.exit(1);
    }
  }

  let child: ChildProcess | undefined;
  let publicUrl: string;
  if (config.mode === "quick") {
    child = spawnCloudflared(buildCloudflaredArgs(config, config.port));
    const origin = await waitForQuickUrl(child);
    publicUrl = `${origin}${config.route}`;
  } else {
    publicUrl = `https://${config.domain}${config.route}`;
  }

  const start = config.dev ? createDevServer : createGameServer;
  const server = await start({
    host: "127.0.0.1",
    port: config.port,
    publicUrl,
    basePath: config.route,
    trustProxy: true,
  });

  if (!child) child = spawnCloudflared(buildCloudflaredArgs(config, server.port));

  console.log(`
  Game Boilerplate — Cloudflare Tunnel (${config.mode})

  Local screen   http://localhost:${server.port}${server.basePath}/
  Public screen  ${publicUrl}/
  Public phones  ${publicUrl}/phone/
`);

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    child?.kill();
    await server.close();
    process.exit(0);
  };
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
  child.once("exit", (code) => {
    if (!closing) {
      console.error(`cloudflared exited (code ${code ?? "null"}). Stopping server.`);
      void shutdown();
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
