"use client";

import { usePathname } from "next/navigation";

import { signInHref } from "@/lib/auth-return";

/** The sign-in page's address, leading back to the page this is shown on. */
export function useSignInHref(page?: "/login" | "/register"): string {
  return signInHref(usePathname(), page);
}
