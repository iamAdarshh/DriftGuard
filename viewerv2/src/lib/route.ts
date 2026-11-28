import { useEffect, useState } from "react";
import { reduced } from "./format";

export type View = "repos" | "overview" | "finding" | "hotspots" | "drift" | "report";
export interface Route {
  repo: string | null;
  view: View;
  arg: string | undefined;
  q: URLSearchParams;
}

/** All state that matters lives in the hash, so every screen can be shared as a link (DESIGN §2). */
export function parse(): Route {
  const [path, q] = location.hash.replace(/^#\/?/, "").split("?");
  const p = (path ?? "").split("/").filter(Boolean);
  const view = (p[1] ?? (p[0] ? "overview" : "repos")) as View;
  return { repo: p[0] ?? null, view, arg: p[2], q: new URLSearchParams(q ?? "") };
}

export function go(hash: string): void {
  const run = () => {
    location.hash = hash;
  };
  if (document.startViewTransition && !reduced) document.startViewTransition(run);
  else run();
}

export function useRoute(): Route {
  const [route, setRoute] = useState(parse);
  useEffect(() => {
    const h = () => setRoute(parse());
    addEventListener("hashchange", h);
    return () => removeEventListener("hashchange", h);
  }, []);
  return route;
}

let timer: number | undefined;
export function toast(msg: string): void {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("on");
  clearTimeout(timer);
  timer = window.setTimeout(() => el.classList.remove("on"), 1800);
}
/** Copies the page URL. Says "copied" only once the clipboard accepted it; the browser may refuse
    (no clipboard API outside secure contexts, or permission denied). */
export async function copyLink(): Promise<boolean> {
  try {
    if (!navigator.clipboard) throw new Error("no clipboard");
    await navigator.clipboard.writeText(location.href);
    toast("Link copied");
    return true;
  } catch {
    toast("Couldn't copy the link. Copy it from the address bar instead.");
    return false;
  }
}
