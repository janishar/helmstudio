import type { Metadata } from "next";
import { SigninForm } from "../auth-form";

export const metadata: Metadata = { title: "Sign in" };

/** Route /signin: `?next=` is where to land after signing in; `?ended=1` after a refused session (/signin/expired). */
export default async function SigninPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; ended?: string }>;
}) {
  const { next, ended } = await searchParams;
  return <SigninForm next={next} ended={ended === "1"} />;
}
