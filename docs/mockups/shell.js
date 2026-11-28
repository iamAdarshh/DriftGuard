/* Shared mockup shell: icon sprite, app bar, theme, toast, sample findings. */
(function () {
  const ICONS = {
    logo: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 3v18M16 3v18" stroke-dasharray="2 2.5"/><path d="M8 9h8M16 15H8"/><path d="m13.5 6.5 2.5 2.5-2.5 2.5"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
    healthy: '<circle cx="12" cy="12" r="9"/><path d="m8 12.5 2.8 2.8L16.5 9.5"/>',
    neutral: '<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>',
    erosion: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5v.01"/>',
    review: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.4M12 17v.01"/>',
    high: '<path d="M5 20v-4M12 20v-9M19 20V5"/>',
    medium: '<path d="M5 20v-4M12 20v-9"/><path d="M19 20V5" opacity=".3"/>',
    low: '<path d="M5 20v-4"/><path d="M12 20v-9M19 20V5" opacity=".3"/>',
    external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
    commit: '<circle cx="12" cy="12" r="3.5"/><path d="M3 12h5.5M15.5 12H21"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
    list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
    map: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2z"/><path d="M9 4v14M15 6v14"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    cycle: '<path d="M20 11a8 8 0 0 0-14.3-4.9L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.3 4.9L20 16"/><path d="M20 20v-4h-4"/>',
    activity: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
    box: '<path d="M21 8 12 3 3 8v8l9 5 9-5V8z"/><path d="M3 8l9 5 9-5M12 13v8"/>',
    rule: '<path d="M9 4h6v3H9z"/><path d="M15 5.5h3a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6.5a1 1 0 0 1 1-1h3"/><path d="m9 14 2 2 4-4"/>',
    sparkle: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6.3 6.3l2.1 2.1M15.6 15.6l2.1 2.1M6.3 17.7l2.1-2.1M15.6 8.4l2.1-2.1"/>',
    print: '<path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="1.5"/><path d="M7 14h10v7H7z"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8v.01"/>',
  };
  const sprite = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  sprite.setAttribute("aria-hidden", "true");
  sprite.style.display = "none";
  sprite.innerHTML = Object.entries(ICONS)
    .map(([id, body]) => `<symbol id="i-${id}" viewBox="0 0 24 24">${body}</symbol>`)
    .join("");
  document.body.prepend(sprite);

  window.icon = (id, label) =>
    `<svg class="icon" ${label ? `role="img" aria-label="${label}"` : 'aria-hidden="true"'}><use href="#i-${id}"/></svg>`;

  // Theme: light default (projector), dark on request; remembered per browser.
  const root = document.documentElement;
  const fromUrl = new URLSearchParams(location.search).get("theme");
  const saved = fromUrl || localStorage.getItem("dg-theme");
  if (saved) root.dataset.theme = saved;

  window.toast = (msg) => {
    let t = document.querySelector(".toast");
    if (!t) {
      t = document.createElement("div");
      t.className = "toast";
      t.setAttribute("role", "status");
      t.setAttribute("aria-live", "polite");
      document.body.append(t);
    }
    t.innerHTML = `${icon("healthy")}<span>${msg}</span>`;
    t.classList.add("show");
    clearTimeout(t._h);
    t._h = setTimeout(() => t.classList.remove("show"), 1800);
  };

  // App bar: crumbs come from data-crumbs on <header class="appbar">.
  const bar = document.querySelector("header.appbar");
  if (bar) {
    const crumbs = JSON.parse(bar.dataset.crumbs || "[]");
    const crumbHtml = crumbs
      .map((c, i) => {
        const last = i === crumbs.length - 1;
        const sep = i ? '<span class="sep" aria-hidden="true">/</span>' : "";
        return last
          ? `${sep}<span aria-current="page">${c[0]}</span>`
          : `${sep}<a href="${c[1]}" class="${i === 0 ? "" : "hide-sm"}">${c[0]}</a>`;
      })
      .join("");
    bar.innerHTML = `
      <a class="wordmark" href="index.html">${icon("logo")}<span>DriftGuard</span></a>
      <nav class="crumbs" aria-label="Breadcrumb">${crumbHtml}</nav>
      <span class="spacer"></span>
      <button class="search-trigger" type="button" aria-label="Search modules, classes and findings">
        ${icon("search")}<span class="label">Jump to module, class, finding</span><span class="kbd">⌘K</span>
      </button>
      <button class="btn btn-icon" type="button" id="theme" aria-label="Switch to dark theme"></button>`;
    const themeBtn = bar.querySelector("#theme");
    const paint = () => {
      const dark = root.dataset.theme === "dark";
      themeBtn.innerHTML = icon(dark ? "sun" : "moon");
      themeBtn.setAttribute("aria-label", dark ? "Switch to light theme" : "Switch to dark theme");
    };
    themeBtn.addEventListener("click", () => {
      root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
      localStorage.setItem("dg-theme", root.dataset.theme);
      paint();
    });
    paint();
    bar.querySelector(".search-trigger").addEventListener("click", () => toast("Command palette opens here (⌘K)"));
  }

  // Copy deep link (DESIGN core task 4: one interaction).
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-copy-link]");
    if (!b) return;
    const url = location.href.split("#")[0] + (b.dataset.copyLink || "");
    navigator.clipboard?.writeText(url).catch(() => {});
    toast("Link copied");
  });

  /* Sample findings. Measurements are real Artemis output (head d8fc451);
     the ranking, severity and LLM text are illustrative until the detectors land. */
  window.SAMPLE_FINDINGS = [
    {
      id: "F-1", kind: "cycle", icon: "cycle", label: "Structural observation", severity: "high",
      title: "Dependency cycle between 2 modules: exercise ⇄ programming",
      facts: "70 files in programming use exercise; 50 files in exercise use programming",
      where: "server · exercises & assessment ⇄ server · programming",
      nodes: ["group:server · exercises & assessment", "group:server · programming"],
      href: "finding.html",
    },
    {
      id: "F-2", kind: "size", icon: "box", label: "Structural observation", severity: "high",
      title: "Oversized, widely used module: exercise, 20.0k lines",
      facts: "Used by 27 other modules; 126 commits in 12 months",
      where: "server · exercises & assessment",
      nodes: ["group:server · exercises & assessment"],
    },
    {
      id: "F-3", kind: "hotspot", icon: "activity", label: "Maintenance hypothesis", severity: "medium",
      title: "Hotspot: iris-base-chatbot.component.ts",
      facts: "29 commits by 9 authors in 12 months; one method with 59 branches",
      where: "client · AI & learning",
      nodes: ["group:client · AI & learning"],
    },
    {
      id: "F-4", kind: "hotspot", icon: "activity", label: "Maintenance hypothesis", severity: "medium",
      title: "Hotspot: programming-exercise-update.component.ts",
      facts: "25 commits by 14 authors; 1,435 lines; one method with 26 branches",
      where: "client · programming",
      nodes: ["group:client · programming"],
    },
    {
      id: "F-5", kind: "hotspot", icon: "activity", label: "Maintenance hypothesis", severity: "low",
      title: "Hotspot: ExamResource.java",
      facts: "21 commits by 9 authors; 999 lines; one method with 21 branches",
      where: "server · exam",
      nodes: ["group:server · exam"],
    },
  ];

  window.sevChip = (s) =>
    `<span class="chip ${s}">${icon(s)}${s[0].toUpperCase() + s.slice(1)}</span>`;
})();
