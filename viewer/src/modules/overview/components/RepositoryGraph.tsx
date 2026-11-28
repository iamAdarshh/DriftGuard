import cytoscape, { type Core, type ElementDefinition } from "cytoscape";
import { useEffect, useRef, useState } from "react";
import { Minus, Plus } from "lucide-react";

const graphElements: ElementDefinition[] = [
  {
    data: { id: "root", label: "src/" },
    position: { x: 520, y: 350 },
    classes: "root",
  },
  {
    data: { id: "platform", label: "platform-web" },
    position: { x: 520, y: 100 },
    classes: "file",
  },
  {
    data: { id: "app", label: "App.tsx" },
    position: { x: 125, y: 112 },
    classes: "file",
  },
  {
    data: { id: "api", label: "api.ts" },
    position: { x: 920, y: 112 },
    classes: "file",
  },
  {
    data: { id: "components", label: "components" },
    position: { x: 250, y: 235 },
    classes: "directory",
  },
  {
    data: { id: "services", label: "services" },
    position: { x: 790, y: 235 },
    classes: "risk",
  },
  {
    data: { id: "button", label: "Button.tsx" },
    position: { x: 145, y: 405 },
    classes: "file",
  },
  {
    data: { id: "auth", label: "auth.ts" },
    position: { x: 925, y: 415 },
    classes: "risk",
  },
  {
    data: { id: "hooks", label: "hooks" },
    position: { x: 310, y: 540 },
    classes: "directory",
  },
  {
    data: { id: "lib", label: "lib" },
    position: { x: 740, y: 540 },
    classes: "directory",
  },
  {
    data: { id: "useauth", label: "useAuth.ts" },
    position: { x: 205, y: 680 },
    classes: "file",
  },
  {
    data: { id: "format", label: "format.ts" },
    position: { x: 850, y: 680 },
    classes: "file",
  },
  { data: { id: "e1", source: "root", target: "platform" }, classes: "edge" },
  { data: { id: "e2", source: "root", target: "components" }, classes: "edge" },
  {
    data: { id: "e3", source: "root", target: "services" },
    classes: "edge risk-edge",
  },
  { data: { id: "e4", source: "root", target: "hooks" }, classes: "edge" },
  { data: { id: "e5", source: "root", target: "lib" }, classes: "edge" },
  { data: { id: "e6", source: "components", target: "app" }, classes: "edge" },
  {
    data: { id: "e7", source: "components", target: "button" },
    classes: "edge",
  },
  { data: { id: "e8", source: "services", target: "api" }, classes: "edge" },
  {
    data: { id: "e9", source: "services", target: "auth" },
    classes: "edge risk-edge",
  },
  { data: { id: "e10", source: "hooks", target: "useauth" }, classes: "edge" },
  { data: { id: "e11", source: "lib", target: "format" }, classes: "edge" },
];

const graphStyle = [
  {
    selector: "node",
    style: {
      shape: "round-rectangle",
      width: "label",
      height: 50,
      padding: "16px",
      "background-color": "#1c2030",
      "border-width": 1.5,
      "border-color": "#343a50",
      label: "data(label)",
      color: "#d9dceb",
      "font-family": "ui-monospace, SFMono-Regular, Menlo, monospace",
      "font-size": 16,
      "text-valign": "center",
      "text-halign": "center",
      "text-wrap": "none",
      "overlay-opacity": 0,
    },
  },
  {
    selector: "node.directory",
    style: {
      "background-color": "#292a40",
      "border-color": "#4b4967",
      color: "#e0dff0",
    },
  },
  {
    selector: "node.risk",
    style: {
      "background-color": "#332a29",
      "border-color": "#89613c",
      color: "#e9c394",
    },
  },
  {
    selector: "node.root",
    style: {
      "background-color": "#7052e8",
      "border-color": "#947cff",
      color: "#fff",
      "font-size": 22,
      width: 126,
      height: 58,
      padding: 0,
      "z-index": 10,
      "underlay-color": "#7052e8",
      "underlay-opacity": 0.13,
      "underlay-padding": 27,
    },
  },
  {
    selector: "edge",
    style: {
      "curve-style": "unbundled-bezier",
      "control-point-distances": 22,
      "control-point-weights": 0.48,
      "line-color": "#42465a",
      width: 1.7,
      "target-arrow-shape": "none",
      "source-arrow-shape": "none",
      opacity: 0.95,
    },
  },
  {
    selector: "edge.risk-edge",
    style: { "line-color": "#a8814b", width: 2.1 },
  },
];

function RepositoryGraph() {
  const containerRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);
  const [zoom, setZoom] = useState(100);

  useEffect(() => {
    if (!containerRef.current) return;
    const cy = cytoscape({
      container: containerRef.current,
      elements: graphElements,
      style: graphStyle as any,
      layout: { name: "preset", fit: true, padding: 28 },
      minZoom: 0.45,
      maxZoom: 1.6,
    });
    cyRef.current = cy;
    const resizeObserver = new ResizeObserver(() => cy.fit(undefined, 28));
    resizeObserver.observe(containerRef.current);
    return () => {
      resizeObserver.disconnect();
      cy.destroy();
      cyRef.current = null;
    };
  }, []);

  const changeZoom = (factor: number) => {
    const cy = cyRef.current;
    if (!cy) return;
    const next = Math.max(
      cy.minZoom(),
      Math.min(cy.maxZoom(), cy.zoom() * factor),
    );
    cy.zoom(next);
    setZoom(Math.round(next * 100));
  };

  return (
    <>
      <div className="absolute inset-x-5 bottom-[88px] top-[148px] bg-[radial-gradient(#252939_0.8px,transparent_0.8px)] bg-[length:40px_40px] max-[640px]:inset-x-2 max-[640px]:bottom-[78px] max-[640px]:top-[122px]">
        <div
          className="size-full"
          ref={containerRef}
          aria-label="Interactive repository dependency graph"
          role="presentation"
        />
      </div>
      <details className="absolute left-10 top-[155px] z-20 max-w-[260px] rounded-lg border border-[#393d4d] bg-[#1c2030] p-3 text-sm text-[#d9dceb] focus-within:outline focus-within:outline-2 focus-within:outline-[#b8a6ef] max-[640px]:left-4 max-[640px]:top-[128px]">
        <summary className="cursor-pointer font-semibold">Graph as a list</summary>
        <ul className="mt-2 space-y-1">
          {graphElements.filter((element) => !element.data.source).map((element) => (
            <li key={element.data.id}>{String(element.data.label)}{element.classes === "risk" ? " — risk hotspot" : ""}</li>
          ))}
        </ul>
      </details>
      <div
        className="pointer-events-none absolute inset-x-5 bottom-[88px] top-[148px] text-[13px] text-[#737d96] max-[640px]:inset-x-2 max-[640px]:bottom-[78px] max-[640px]:top-[122px]"
        aria-hidden="true"
      >
        <span className="absolute left-[19%] top-[36%]">18 files</span>
        <span className="absolute right-[20%] top-[36%]">
          8 files · 3 issues
        </span>
        <span className="absolute bottom-[23%] left-[26%]">6 files</span>
        <span className="absolute bottom-[23%] right-[28%]">10 files</span>
      </div>
      <div className="absolute inset-x-10 bottom-6 flex h-[60px] items-end justify-between border-t border-[#303341] pb-px max-[640px]:inset-x-[18px] max-[640px]:bottom-[18px] max-[640px]:h-[54px]">
        <div className="flex items-center gap-7 text-[15px] text-[#9298ab] max-[640px]:gap-3 max-[640px]:text-[10px]">
          <span className="flex items-center gap-2.5 max-[640px]:gap-1">
            <i className="size-[9px] rounded-full bg-[#a28ae9] max-[640px]:size-[7px]" />
            Directory
          </span>
          <span className="flex items-center gap-2.5 max-[640px]:gap-1">
            <i className="size-[9px] rounded-full bg-[#697b9d] max-[640px]:size-[7px]" />
            File
          </span>
          <span className="flex items-center gap-2.5 max-[640px]:gap-1">
            <i className="size-[9px] rounded-full bg-[#e9b96a] max-[640px]:size-[7px]" />
            Risk hotspot
          </span>
        </div>
        <div className="flex h-11 items-center gap-2 rounded-xl border border-[#393d4d] bg-[#232634] px-2 text-[#c0c2ce] max-[640px]:h-[35px] max-[640px]:gap-0.5">
          <button
            className="grid size-[34px] place-items-center rounded-md hover:bg-white/10 max-[640px]:size-7"
            onClick={() => changeZoom(1 / 1.15)}
            aria-label="Zoom out"
          >
            <Minus size={15} aria-hidden="true" />
          </button>
          <span className="min-w-[58px] text-center text-sm max-[640px]:min-w-[37px] max-[640px]:text-[11px]">
            {zoom}%
          </span>
          <button
            className="grid size-[34px] place-items-center rounded-md hover:bg-white/10 max-[640px]:size-7"
            onClick={() => changeZoom(1.15)}
            aria-label="Zoom in"
          >
            <Plus size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
    </>
  );
}

export default RepositoryGraph;
