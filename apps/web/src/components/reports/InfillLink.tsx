"use client";

import Link from "@/components/LocaleLink";
import { useSession } from "@/lib/auth-client";
import { isAdmin } from "@/lib/permissions";
import type { Report } from "@/lib/reports/reports";

/** Where a reported race or class variant is made again. Admins only, as the page is. */
export default function InfillLink({ report }: { report: Report }) {
  const { data: session } = useSession();
  if (!report.lineId || !report.context?.fields.variants || !isAdmin(session?.user.role)) return null;
  return (
    <Link href={`/back/infill?q=${encodeURIComponent(report.lineId)}`} className="mt-1.5 inline-block underline underline-offset-2">
      Open in Infill
    </Link>
  );
}
