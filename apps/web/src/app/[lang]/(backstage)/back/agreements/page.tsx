import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { BackHeaderView } from "@/components/AdminHeaderView";
import { Contained } from "@/components/Width";
import { withdrawals } from "@/lib/agreement/removals";
import { REMOVAL_DAYS } from "@/lib/agreement/text";
import { isAdmin } from "@/lib/permissions";
import { currentSession } from "@/lib/session";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Agreements · Spoken" };

export const dynamic = "force-dynamic";

const day = (value: string) => new Date(value).toLocaleDateString("en-GB", { dateStyle: "medium", timeZone: "UTC" });

/** Voice actors who withdrew from their agreement, and the removals clause 4 owes them. */
export default async function Page() {
  const session = await currentSession();
  if (!session || !isAdmin(session.user.role)) notFound();

  const rows = await withdrawals();
  const now = Date.now();
  const head = "text-muted-foreground border-b text-xs font-medium";

  return (
    <main className="pb-36">
      <BackHeaderView
        tab="agreements"
        description={`Voice actors who withdrew from their agreement. Before release, recast the role and don't use their recordings. After release, remove and replace them in the next update, within ${REMOVAL_DAYS} days. An actor leaves the owed list once none of their recordings is live.`}
      />
      <Contained className="pt-6">
        {rows.length === 0 ? (
          <p className="text-muted-foreground text-sm">Nobody has withdrawn.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left">
                <th className={cn(head, "py-2")}>Voice actor</th>
                <th className={cn(head, "py-2 pl-4")}>Withdrew</th>
                <th className={cn(head, "py-2 pl-4")}>Remove by</th>
                <th className={cn(head, "py-2 pl-4 text-right")}>Live recordings</th>
                <th className={cn(head, "py-2 pl-4")}>Their note</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const owed = row.liveRecordings > 0;
                const late = owed && new Date(row.dueAt).getTime() < now;
                return (
                  <tr key={row.userId} className={cn("border-b align-top", !owed && "text-muted-foreground")}>
                    <td className="py-2">
                      <div className="font-medium">{row.creditName}</div>
                      <div className="text-muted-foreground text-xs">
                        {row.legalName} · {row.email}
                      </div>
                    </td>
                    <td className="py-2 pl-4 whitespace-nowrap">{day(row.withdrawnAt)}</td>
                    <td className={cn("py-2 pl-4 whitespace-nowrap", late && "text-destructive font-medium")}>
                      {owed ? day(row.dueAt) : "done"}
                    </td>
                    <td className="py-2 pl-4 text-right tabular-nums">{row.liveRecordings}</td>
                    <td className="py-2 pl-4">{row.note ?? ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Contained>
    </main>
  );
}
