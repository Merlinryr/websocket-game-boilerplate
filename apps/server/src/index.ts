import { readFileSync } from "node:fs";
import { networkEnv } from "./network.ts";
import { createGameServer } from "./server.ts";

/** TLS_CERT and TLS_KEY are file paths. */
const { HOST, TRUST_PROXY, TLS_CERT, TLS_KEY } = process.env;

const { baseUrl } = await createGameServer({
  ...networkEnv(),
  host: HOST || "0.0.0.0",
  trustProxy: TRUST_PROXY === "1",
  tls: TLS_CERT && TLS_KEY ? { cert: readFileSync(TLS_CERT), key: readFileSync(TLS_KEY) } : undefined,
});
console.log(`Game Boilerplate: ${baseUrl}/`);
