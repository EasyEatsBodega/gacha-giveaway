import "server-only";
import type { Prisma } from "@prisma/client";
import type { DbTx } from "./db";

export type AuditEntry = {
  actor: string;
  action: string;
  subjectType?: "giveaway" | "entry" | "winner" | "deposit" | "purchase";
  subjectId?: string;
  details?: Prisma.InputJsonValue;
};

/** Every state change and admin action goes through here. */
export async function audit(tx: DbTx, entry: AuditEntry) {
  await tx.auditLog.create({ data: entry });
}
