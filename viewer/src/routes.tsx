import type { RouteObject } from "react-router";
import { AppShell, type CrumbHandle } from "./components/AppShell";
import { Home } from "./routes/Home";
import { NotFound, RouteError } from "./routes/NotFound";

/* All app state lives in the URL (DESIGN.md §2): repo, snapshot, finding, drill-down path. */
export const routes: RouteObject[] = [
  {
    element: <AppShell />,
    errorElement: <RouteError />,
    children: [
      {
        index: true,
        element: <Home />,
        handle: { crumbs: () => [{ label: "Repos" }] } satisfies CrumbHandle,
      },
      { path: "*", element: <NotFound /> },
    ],
  },
];
