import { serverEnv } from "@/env/server";
import { createPrismaClient } from "./client";

type AppPrismaClient = ReturnType<typeof createPrismaClient>;

const globalForPrisma = globalThis as {
  prisma?: AppPrismaClient;
  prismaDatabaseUrl?: string;
};

const databaseUrl = serverEnv.DATABASE_URL;
const reusableClient = globalForPrisma.prismaDatabaseUrl === databaseUrl ? globalForPrisma.prisma : undefined;

export const prisma = reusableClient ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
  globalForPrisma.prismaDatabaseUrl = databaseUrl;
}

export default prisma;
