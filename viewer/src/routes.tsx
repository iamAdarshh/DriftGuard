import type { RouteObject } from "react-router";
import { AppShell, type CrumbHandle } from "./components/AppShell";
import { displayName } from "./lib/repos";
import { Drift } from "./routes/Drift";
import { Explore } from "./routes/Explore";
import { FindingPage } from "./routes/FindingPage";
import { NotFound, RouteError } from "./routes/NotFound";
import { RepoOverview } from "./routes/RepoOverview";
import { Report } from "./routes/Report";
import { Repos } from "./routes/Repos";

/* All app state lives in the URL (DESIGN.md §2): repo, snapshot, finding, drill-down path. */
export const routes: RouteObject[] = [
  {
    element: <AppShell />,
    errorElement: <RouteError />,
    children: [
      {
        index: true,
        element: <Repos />,
        handle: { crumbs: () => [{ label: "Repos" }] } satisfies CrumbHandle,
      },
      {
        path: ":repo",
        element: <RepoOverview />,
        handle: {
          crumbs: (p) => [
            { label: "Repos", to: "/" },
            { label: displayName(p.repo ?? "") },
          ],
        } satisfies CrumbHandle,
      },
      {
        path: ":repo/report",
        element: <Report />,
        handle: {
          crumbs: (p) => [
            { label: "Repos", to: "/" },
            {
              label: displayName(p.repo ?? ""),
              to: `/${encodeURIComponent(p.repo ?? "")}`,
            },
            { label: "Report" },
          ],
        } satisfies CrumbHandle,
      },
      {
        path: ":repo/findings/:id",
        element: <FindingPage />,
        handle: {
          crumbs: (p) => [
            { label: "Repos", to: "/" },
            {
              label: displayName(p.repo ?? ""),
              to: `/${encodeURIComponent(p.repo ?? "")}`,
            },
            { label: "Finding" },
          ],
        } satisfies CrumbHandle,
      },
      {
        path: ":repo/explore",
        element: <Explore />,
        handle: {
          crumbs: (p) => [
            { label: "Repos", to: "/" },
            {
              label: displayName(p.repo ?? ""),
              to: `/${encodeURIComponent(p.repo ?? "")}`,
            },
            { label: "Explore" },
          ],
        } satisfies CrumbHandle,
      },
      {
        path: ":repo/drift",
        element: <Drift />,
        handle: {
          crumbs: (p) => [
            { label: "Repos", to: "/" },
            {
              label: displayName(p.repo ?? ""),
              to: `/${encodeURIComponent(p.repo ?? "")}`,
            },
            { label: "Since March 2025" },
          ],
        } satisfies CrumbHandle,
      },
      { path: "*", element: <NotFound /> },
    ],
  },
];
