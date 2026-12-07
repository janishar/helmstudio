// The board's loading state (MagicBoard frame 11), light enough for the route's first paint: the shared editor
// skeleton (kit EditorSkeleton, plan 62 P1).
import "./magic.css";
import { EditorSkeleton } from "@/components/kit";

/** The board's loading state: the bars of lanes to come; `failed` (ErrorStates a3): the board didn't load, its note
 * and Retry over the bars. */
export function LoadingBoard({ failed }: { failed?: React.ReactNode }) {
  return <EditorSkeleton label="Loading the board" failed={failed} className="mg" />;
}
