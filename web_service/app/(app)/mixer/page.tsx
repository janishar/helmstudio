import type { Metadata } from "next";
import { MixerScreen } from "@/components/mixer/screen";

export const metadata: Metadata = { title: "Mixer" };

/** Route /mixer (plan 64): mixes in studio; `?m=<id>` opens that mix. */
export default function MixerRoute() {
  return <MixerScreen />;
}
