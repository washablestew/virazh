import { z } from "zod";
import { buildApp } from "./app.js";

const env = z
  .object({
    PORT: z.coerce.number().int().positive().default(3000),
    HOST: z.string().default("0.0.0.0"),
    DATABASE_URL: z.string().url().optional(),
    PUBLIC_ORIGIN: z.string().url().optional(),
  })
  .parse(process.env);

const { app } = await buildApp({
  ...(env.DATABASE_URL ? { databaseUrl: env.DATABASE_URL } : {}),
  ...(env.PUBLIC_ORIGIN ? { publicOrigin: env.PUBLIC_ORIGIN } : {}),
  logger: true,
});

await app.listen({ port: env.PORT, host: env.HOST });
