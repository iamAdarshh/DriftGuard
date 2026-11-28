import type { RouteObject } from "react-router";
import { AppShell, type CrumbHandle } from "./components/AppShell";
import { displayName } from "./lib/repos";
import { NotFound, RouteError } from "./routes/NotFound";
import { RepoOverview } from "./routes/RepoOverview";
import { Repos } from "./routes/Repos";

/* All app state lives in the URL (DESIGN.md §2): repo, snapshot, finding, drill-down path. */
export const routes: RouteObject[] = [
  {
    element: <AppShell />,
    errorElement: <RouteError />,
    children: [
      { index: true, element: <Repos />, handle: { crumbs: () => [{ label: "Repos" }] } satisfies CrumbHandle },
      {
        path: ":repo",
        element: <RepoOverview />,
        handle: {
          crumbs: (p) => [{ label: "Repos", to: "/" }, { label: displayName(p.repo ?? "") }],
        } satisfies CrumbHandle,
      },
      { path: "*", element: <NotFound /> },
    ],
  },
];
