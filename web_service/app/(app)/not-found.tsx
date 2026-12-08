import Link from "next/link";

/** An unknown signed-in route (RedesignHubSystem S12): the dock stays, "Not found" and Home. */
export default function NotFound() {
  return (
    <main
      id="main"
      className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center"
    >
      <h1 className="font-display text-[22px] font-bold">Not found</h1>
      <Link href="/" className="chip">
        Home
      </Link>
    </main>
  );
}
