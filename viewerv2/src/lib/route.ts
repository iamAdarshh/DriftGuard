import { useEffect, useState } from "react";
import { reduced } from "./format";
import type { Repo } from "./types";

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

export function repoHref(repo: Pick<Repo, "id" | "runId">, path = "", query?: Record<string, string>): string {
  const params = new URLSearchParams(query);
  if (repo.runId) params.set("run", repo.runId);
  const search = params.toString();
  return `#/${repo.id}${path}${search ? `?${search}` : ""}`;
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
export function copyLink(): void {
  void navigator.clipboard?.writeText(location.href);
  toast("Link copied");
}
