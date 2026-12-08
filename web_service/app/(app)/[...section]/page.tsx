import type { Metadata } from "next";
import { notFound } from "next/navigation";

export const metadata: Metadata = { title: "Not found" };

/** Any address no page owns: the signed-in 404 (not-found.tsx) inside the dock. The later-milestone placeholder this
 * route held is gone (RedesignHubSystem S12); the catch-all stays, else an unknown address loses the dock. */
export default function Unknown() {
  notFound();
}
