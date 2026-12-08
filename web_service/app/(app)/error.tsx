"use client";
// An unexpected render error in a signed-in page (RedesignAssistantGlobal G13): the dock (the layout above) and the
// page's header stay; "Page failed", Retry, and Copy details (the message, its digest and the address, for a report).
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { CircleAlert, Copy } from "lucide-react";
import { EmptyState, PageHeader } from "@/components/kit";

/** The page's name from its first segment: "/" is Create, "/gallery/…" Gallery. */
const pageName = (path: string) => {
  const seg = path.split("/")[1] ?? "";
  return seg ? seg[0].toUpperCase() + seg.slice(1) : "Create";
};

export default function PageError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const path = usePathname() ?? "/";
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    console.error(error);
  }, [error]);
  const details = [`${error?.name ?? "Error"}: ${error?.message ?? ""}`, error?.digest, path]
    .filter(Boolean)
    .join("\n");
  return (
    <main id="main" className="flex min-w-0 flex-1 flex-col px-5 pt-4 pb-5">
      <PageHeader title={pageName(path)} />
      <div role="alert" className="grid flex-1 place-items-center">
        <EmptyState
          action={
            <span className="flex gap-2">
              <button type="button" className="key h-key px-[18px]" onClick={retry}>
                Retry
              </button>
              <button
                type="button"
                className="chip"
                onClick={() => navigator.clipboard?.writeText(details).then(() => setCopied(true))}
              >
                <Copy size={14} aria-hidden />
                {copied ? "Copied" : "Copy details"}
              </button>
            </span>
          }
        >
          <CircleAlert size={22} aria-hidden className="mx-auto mb-2 block text-t2" />
          <b className="font-display text-[20px] text-t1">Page failed</b>
        </EmptyState>
      </div>
    </main>
  );
}
