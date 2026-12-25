import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "sqlite",
  dbCredentials: {
    url: process.env.MAILDOCK_DATA_DIR
      ? `${process.env.MAILDOCK_DATA_DIR}/maildock.db`
      : "./data/maildock.db",
  },
});
