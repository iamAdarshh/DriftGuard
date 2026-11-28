import { Link, NavLink, useParams, useSearchParams } from "react-router";
import CommandPalette from "./CommandPalette";

function Navbar({ repoId }: { repoId?: string }) {
  const { repo } = useParams();
  const [params] = useSearchParams();
  const selected = repoId || repo || params.get("repo");
  const base = selected ? `/${encodeURIComponent(selected)}` : "/overview";
  const snapshot = params.get("snapshot") === "pre_ai" ? "?snapshot=pre_ai" : "";
  const navigation = [
    { label: "Overview", to: `${base}${snapshot}` },
    { label: "Explore", to: selected ? `${base}/explore${snapshot}` : "/explore" },
    ...(selected ? [
      { label: "Drift", to: `${base}/drift` },
      { label: "Report", to: `${base}/report${snapshot}` },
    ] : []),
  ];
  return (
    <header className="relative flex min-h-[29] w-full flex-wrap items-center border-b border-[#e4e6ec] bg-white px-[3.8%] max-[900px]:min-h-[22] max-[900px]:px-6 max-[600px]:min-h-[18.5] max-[600px]:gap-2.5 max-[600px]:px-[4.25] max-[600px]:pb-0 max-[600px]:pt-3 pt-6 print:hidden">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-0 focus:left-0 focus:z-50 focus:bg-white focus:p-3 focus:text-brand">Skip to main content</a>
      <Link
        className="flex shrink-0 items-center gap-4 whitespace-nowrap font-[Manrope,Arial,sans-serif] text-[34px] font-extrabold tracking-[-1.4px] text-[#171a25] no-underline max-[900px]:gap-3 max-[900px]:text-[28px] max-[600px]:gap-2.5 max-[600px]:text-2xl pb-6"
        to="/overview"
        aria-label="DriftGuard home"
      >
        <img src="/driftGuardLogo.png" alt="DriftGuard Logo" className="w-60 max-sm:w-40" />
      </Link>
      <nav
        className="ml-[8.3%] flex self-stretch items-stretch gap-8 max-xl:ml-8 max-lg:order-3 max-lg:ml-0 max-lg:w-full max-sm:justify-between max-sm:gap-3"
        aria-label="Main navigation"
      >
        {navigation.map((item) => (
          <NavLink
            end
            className={({ isActive }) =>
              `relative flex items-center px-1 pb-6 text-xl font-semibold no-underline transition-all hover:text-[#202330] hover:after:absolute hover:after:inset-x-0 hover:after:bottom-0 hover:after:h-1 hover:after:rounded-full  ${
                isActive
                  ? "text-[#202330] after:absolute after:inset-x-0 after:bottom-0 after:h-1 after:rounded-full after:bg-[#7052e8]"
                  : "text-[#697286]"
              }`
            }
            to={item.to}
            key={item.label}
          >
            {item.label}
          </NavLink>
        ))}
      </nav>
      <CommandPalette repoId={selected ?? undefined} />
    </header>
  );
}

export default Navbar;
