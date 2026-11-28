import { Link, NavLink } from "react-router";
import CommandPalette from "./CommandPalette";

const navigation = ["Overview", "Explore", "Settings"] as const;

function Navbar() {
  return (
    <header className="relative flex min-h-[29] w-full items-center border-b border-[#e4e6ec] bg-white px-[3.8%] max-[900px]:min-h-[22] max-[900px]:px-6 max-[600px]:min-h-[18.5] max-[600px]:flex-wrap max-[600px]:gap-2.5 max-[600px]:px-[4.25] max-[600px]:pb-0 max-[600px]:pt-3 pt-6">
      <Link
        className="flex shrink-0 items-center gap-4 whitespace-nowrap font-[Manrope,Arial,sans-serif] text-[34px] font-extrabold tracking-[-1.4px] text-[#171a25] no-underline max-[900px]:gap-3 max-[900px]:text-[28px] max-[600px]:gap-2.5 max-[600px]:text-2xl pb-6"
        to="/overview"
        aria-label="DriftGuard home"
      >
        <img src="/driftGuardLogo.png" alt="DriftGuard Logo" className="w-60" />
      </Link>
      <nav
        className="ml-[8.3%] flex self-stretch items-stretch gap-[54px]"
        aria-label="Main navigation"
      >
        {navigation.map((item) => (
          <NavLink
            className={({ isActive }) =>
              `relative flex items-center px-1 pb-6 text-xl font-semibold no-underline transition-all hover:text-[#202330] hover:after:absolute hover:after:inset-x-0 hover:after:bottom-0 hover:after:h-1 hover:after:rounded-full  ${
                isActive
                  ? "text-[#202330] after:absolute after:inset-x-0 after:bottom-0 after:h-1 after:rounded-full after:bg-[#7052e8]"
                  : "text-[#777e91]"
              }`
            }
            to={`/${item.toLowerCase()}`}
            key={item}
          >
            {item}
          </NavLink>
        ))}
      </nav>
      <CommandPalette />
    </header>
  );
}

export default Navbar;
