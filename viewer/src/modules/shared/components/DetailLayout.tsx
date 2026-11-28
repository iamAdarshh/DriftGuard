import { Link, Outlet, useParams, useSearchParams } from "react-router";
import Navbar from "./Navbar";
import { displayName } from "../../../lib/repos";

/** Main's reading pages, contained in P3's navigation and visual tokens. */
export default function DetailLayout() {
  const { repo } = useParams();
  const [params] = useSearchParams();
  const snapshot = params.get("snapshot") === "pre_ai" ? "?snapshot=pre_ai" : "";
  return (
    <>
      <Navbar />
      <main id="main" tabIndex={-1} className="p3-detail min-h-screen bg-workspace px-[3.8%] py-8 text-text max-sm:px-4 print:bg-white print:p-0">
        <div className="mx-auto grid max-w-7xl min-w-0 gap-6">
          {repo && (
            <nav aria-label="Breadcrumb" className="text-sm print:hidden">
              <Link to={`/${encodeURIComponent(repo)}${snapshot}`}>
                {displayName(repo)} overview
              </Link>
            </nav>
          )}
          <Outlet />
        </div>
      </main>
    </>
  );
}
