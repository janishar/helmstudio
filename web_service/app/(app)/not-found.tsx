import Link from "next/link";

/** An unknown signed-in route (RedesignHubSystem S12): Not found and Home; the dock stays (the [...section] page
 * already titles it "Not found"). */
export default function NotFound() {
  return (
    <main
      id="main"
      className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center"
    >
      <h1 className="font-display text-display">Not found</h1>
      <Link href="/" className="chip">
        Home
      </Link>
    </main>
  );
}
