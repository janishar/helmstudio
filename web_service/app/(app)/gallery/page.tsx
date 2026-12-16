import type { Metadata } from "next";
import { Gallery } from "@/components/gallery/gallery";
import { PAGE, PAGE_GROUP } from "@/lib/page-sizes";
import { initial, serverApi } from "@/lib/server-api";

export const metadata: Metadata = { title: "Gallery" };

/** Route /gallery: every take of the user, with search, filters, uploads and the take actions; `?batch=<id>` (the
 * Pipelines list's Open collection) starts filtered to that batch; `?take=<id>` (Show in Gallery, plan 62 G3) starts with that take selected; `?kind=` (image, video, audio: Storage's Open in Gallery, plan 78) starts on that kind; `?group=session` (API 1.172, the Assistant's navigate) starts grouped by session. The first page (grouped by name, the default) is read
 * here; if that fails, or the viewer's list is another, Gallery loads it itself. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ batch?: string; take?: string; kind?: string; group?: string }>;
}) {
  const { batch, take, kind: k, group: g } = await searchParams;
  const group = g === "session" ? g : undefined;
  const kind = (["image", "video", "audio"] as const).find((x) => x === k);
  const api = await serverApi();
  const [first, b] = await Promise.all([
    initial(
      api.GET("/v1/studio/takes", {
        params: {
          query: {
            limit: PAGE,
            group: group ?? PAGE_GROUP,
            ...(batch && { batch_id: batch }),
            ...(kind && { kind }),
          },
        },
      }),
    ),
    batch
      ? initial(api.GET("/v1/studio/batches/{batch_id}", { params: { path: { batch_id: batch } } }))
      : null,
  ]);
  return (
    <Gallery
      initial={first ?? undefined}
      batch={batch ? { id: batch, title: b?.title ?? "" } : undefined}
      take={take}
      kind={kind}
      group={group}
    />
  );
}
