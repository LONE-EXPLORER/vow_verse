import { prisma } from "@vowverse/db";
import { buildApp } from "./app";
import { loadConfig } from "./config";

const config = loadConfig();
const app = await buildApp({ config, logger: true });

await app.listen({ port: config.port, host: config.host });

const shutdown = async () => {
  await app.close();
  await prisma.$disconnect();
  process.exit(0);
};

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void shutdown();
  });
}
