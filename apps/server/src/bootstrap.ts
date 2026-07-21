import { z } from "zod";
import { migrateDatabase } from "./migrate.js";

const databaseUrl = z.string().url().parse(process.env.DATABASE_URL);
await migrateDatabase(databaseUrl);
await import("./index.js");
