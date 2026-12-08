"use client";
// The Mixer route's client entry: the page and its engine (Tone.js) load only here, in the browser (plan 64).
import dynamic from "next/dynamic";

const Page = dynamic(() => import("@/components/mixer/mixer").then((m) => m.MixerPage), {
  ssr: false,
  loading: () => (
    <main id="main" className="flex-1 px-5 pt-4" aria-busy>
      <span className="sr-only">Loading the mixer</span>
    </main>
  ),
});

export function MixerScreen() {
  return <Page />;
}
