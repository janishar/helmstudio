"use client";
// The Timeline route's client entry: the editor (its maths, preview engine and lanes) loads only here, on demand.
import dynamic from "next/dynamic";
import { EditorSkeleton } from "@/components/kit";

const Editor = dynamic(() => import("@/components/timeline/editor").then((m) => m.TimelineEditor), {
  ssr: false,
  loading: () => <EditorSkeleton label="Loading the timeline" />,
});

export function TimelineScreen({ id }: { id?: string }) {
  return <Editor id={id} />;
}
