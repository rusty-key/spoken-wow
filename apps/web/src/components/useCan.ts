"use client";

import { useSession } from "@/lib/auth-client";
import { can, type Capability, type Viewer } from "@/lib/permissions";

import { useGrants } from "./GrantsProvider";
import { useLang } from "./LangProvider";

/** Who is looking: the session's role and the grants GrantsProvider fetched, none until they arrive. */
export function useViewer(): Viewer | null {
  const { data: session } = useSession();
  const grants = useGrants();
  return session ? { role: session.user.role, grants } : null;
}

/**
 * What the viewer may do on this page, in its language: the session's role and the grants
 * GrantsProvider fetched. Until the grants arrive the answer is the role's alone, which is
 * everything for an admin and nothing for anybody else.
 */
export function useCan(): (capability: Capability) => boolean {
  const lang = useLang();
  const viewer = useViewer();
  return (capability) => can(viewer, capability, lang);
}
