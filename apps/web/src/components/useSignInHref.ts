"use client";

import { usePathname } from "next/navigation";

import { signInHref } from "@/lib/auth-return";

export function useSignInHref(): string {
  return signInHref(usePathname());
}
