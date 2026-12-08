"use client";
// The Graph view while its bundle loads (RedesignCreateDeep CD16): shimmer node cards on the canvas; after 10 s
// "Graph didn't load" and Retry (the page again: a chunk that failed is fetched anew). Its own file so Create's
// bundle does not pull @xyflow/react.
import { useEffect, useState } from "react";

const NODES = [
  [40, 60],
  [40, 200],
  [290, 120],
  [540, 120],
];

export function GraphLoading({ after = 10_000 }: { after?: number }) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setLate(true), after);
    return () => clearTimeout(t);
  }, [after]);
  return (
    <main id="main" className="flex min-w-0 flex-[999_1_560px] flex-col px-5 pt-4 pb-5">
      <div className="panel relative min-h-[620px] grow" style={{ background: "var(--in)" }}>
        {late ? (
          <div
            role="alert"
            className="absolute inset-0 flex flex-col items-center justify-center gap-3"
          >
            <span className="text-body">Graph didn&apos;t load</span>
            <button type="button" className="chip" onClick={() => window.location.reload()}>
              Retry
            </button>
          </div>
        ) : (
          <div role="status" aria-label="Loading the graph" aria-busy>
            {NODES.map(([x, y]) => (
              <span
                key={`${x} ${y}`}
                className="sk absolute h-[52px] w-[200px] rounded-[14px]"
                style={{ left: x, top: y }}
              />
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
