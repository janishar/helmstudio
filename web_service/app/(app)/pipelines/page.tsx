import { isCode } from "@/lib/code";
import type { Metadata } from "next";
import { Pipelines } from "@/components/pipelines/pipelines";
import { BATCH_PAGE } from "@/lib/page-sizes";
import type { S } from "@/lib/api";
import { initial, serverApi } from "@/lib/server-api";

export const metadata: Metadata = { title: "Pipelines" };

/** Route /pipelines (`?tab=batches`): the saved pipelines, the batches and New batch. The first page of batches, the pipelines
 * and the workflows are read here; if a read fails, Pipelines loads them itself. */
export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  const api = await serverApi();
  const [b, w, p] = await Promise.all([
    initial(api.GET("/v1/studio/batches", { params: { query: { limit: BATCH_PAGE } } })),
    initial(api.GET("/v1/studio/workflows", { params: { query: { off: "include" } } })),
    initial(api.GET("/v1/studio/pipelines")),
  ]);
  return (
    <Pipelines
      initial={b ?? undefined}
      // a picker only: workflows on a model turned off are left out (plan 70)
      workflows={w?.workflows.filter((x) => !isCode(x) && !x.off)}
      pipelines={p?.pipelines as S<"Pipeline">[] | undefined}
      tab={tab === "batches" ? "batches" : "pipelines"}
    />
  );
}
