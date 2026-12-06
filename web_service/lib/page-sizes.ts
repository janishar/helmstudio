// Page sizes the server pages read too: this module imports nothing, so a server page never pulls client code (a
// "use client" export is a client reference on the server; lib/api.ts pulls lib/health.ts's hooks).

/** The Gallery's first page of takes. */
export const PAGE = 60;
/** The Gallery's first page is read grouped by name (Stack names, on by default; API 1.139): the list it shows first. */
export const PAGE_GROUP = "name" as const;
/** The Pipelines list's page of batches. */
export const BATCH_PAGE = 20;
