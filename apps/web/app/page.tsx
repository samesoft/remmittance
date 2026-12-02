"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Entry hands off to login, which owns the only pre-workspace session bootstrap. */
export default function HomePage() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/login");
  }, [router]);

  return null;
}
