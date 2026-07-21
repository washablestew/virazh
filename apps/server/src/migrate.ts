import { existsSync } from "node:fs";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

export async function migrateDatabase(databaseUrl: string): Promise<void> {
  const migrationsFolder = join(process.cwd(), "apps", "server", "drizzle");
  if (!existsSync(migrationsFolder)) {
    throw new Error(`Не найдены миграции PostgreSQL: ${migrationsFolder}`);
  }
  const client = postgres(databaseUrl, { max: 1 });
  try {
    await migrate(drizzle(client), { migrationsFolder });
  } finally {
    await client.end();
  }
}
