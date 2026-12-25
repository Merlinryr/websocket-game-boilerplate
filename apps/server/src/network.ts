import { networkInterfaces } from "node:os";

const PRIVATE_RANGES = [/^192\.168\./, /^10\./, /^172\.(1[6-9]|2\d|3[01])\./];

export function detectLanHost(): string {
  const addresses = Object.values(networkInterfaces())
    .flatMap((found) => found ?? [])
    .filter(({ family, internal }) => family === "IPv4" && !internal)
    .map(({ address }) => address);
  return PRIVATE_RANGES.map((range) => addresses.find((address) => range.test(address))).find(Boolean) ?? addresses[0] ?? "127.0.0.1";
}

export function normalizeBasePath(raw?: string): string {
  if (!raw) return "";
  const cleaned = `/${raw.trim()}`.replace(/\/+/g, "/").replace(/\/+$/, "");
  return cleaned === "/" ? "" : cleaned;
}

export type BaseUrlOptions = { publicUrl?: string; lanHost?: string; basePath?: string; tls?: unknown };

export function basePathOf({ basePath, publicUrl }: Pick<BaseUrlOptions, "basePath" | "publicUrl"> = {}): string {
  if (basePath !== undefined) return normalizeBasePath(basePath);
  if (!publicUrl) return "";
  try {
    return normalizeBasePath(new URL(publicUrl).pathname);
  } catch {
    return "";
  }
}

export function buildBaseUrl(port: number, { publicUrl, lanHost, basePath, tls }: BaseUrlOptions = {}): string {
  if (publicUrl) return publicUrl.replace(/\/+$/, "");
  return `${tls ? "https" : "http"}://${lanHost || detectLanHost()}:${port}${normalizeBasePath(basePath)}`;
}

export const buildJoinUrl = (baseUrl: string, code: string) => `${baseUrl}/phone/?code=${code}`;

export const networkEnv = ({ PORT, PUBLIC_URL, LAN_HOST, BASE_PATH } = process.env) => ({
  port: Number(PORT || 3000),
  publicUrl: PUBLIC_URL,
  lanHost: LAN_HOST,
  basePath: BASE_PATH,
});
