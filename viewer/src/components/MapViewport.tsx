import {
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { Maximize, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "./ui/button";

const ZOOM_STEP = 1.25;
const MAX_ZOOM = 2.5;

type Props = {
  viewportRef: RefObject<HTMLDivElement | null>;
  width: number;
  height: number;
  children: ReactNode;
};

export function MapViewport({ viewportRef, width, height, children }: Props) {
  const diagram = useRef<HTMLDivElement>(null);
  const anchor = useRef<{ x: number; y: number } | null>(null);
  const [zoom, setZoom] = useState<number | "fit">(1);
  const [fitScale, setFitScale] = useState(1);
  const scale = zoom === "fit" ? fitScale : zoom;
  const minZoom = Math.min(fitScale, 0.25);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const observer = new ResizeObserver(([entry]) => {
      const size = entry?.contentRect;
      if (size?.width && size.height) {
        setFitScale(Math.min(1, size.width / width, size.height / height));
      }
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [viewportRef, width, height]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const content = diagram.current;
    const point = anchor.current;
    anchor.current = null;
    if (!viewport || !content) return;
    if (zoom === "fit") {
      viewport.scrollTo(0, 0);
    } else if (point) {
      const frame = viewport.getBoundingClientRect();
      const bounds = content.getBoundingClientRect();
      viewport.scrollBy(
        bounds.left +
          point.x * bounds.width -
          frame.left -
          viewport.clientWidth / 2,
        bounds.top +
          point.y * bounds.height -
          frame.top -
          viewport.clientHeight / 2,
      );
    }
  }, [viewportRef, zoom, scale]);

  const changeZoom = (direction: number) => {
    const viewport = viewportRef.current;
    const content = diagram.current;
    if (!viewport || !content) return;
    const frame = viewport.getBoundingClientRect();
    const bounds = content.getBoundingClientRect();
    // Track the graph point at the center of the viewport so zoom keeps context.
    anchor.current = {
      x: (frame.left + viewport.clientWidth / 2 - bounds.left) / bounds.width,
      y: (frame.top + viewport.clientHeight / 2 - bounds.top) / bounds.height,
    };
    setZoom(
      Math.min(MAX_ZOOM, Math.max(minZoom, scale * ZOOM_STEP ** direction)),
    );
  };

  return (
    <div className="relative">
      <div
        ref={viewportRef}
        role="region"
        aria-label="Map canvas"
        tabIndex={0}
        className="overflow-auto bg-bg p-2 pb-12"
        style={{
          height: `min(66dvh, calc(${height}px + 14 * var(--spacing)))`,
        }}
      >
        <div className="grid min-h-full w-max min-w-full place-items-center">
          <div ref={diagram} style={{ width: width * scale }}>
            {children}
          </div>
        </div>
      </div>
      <div
        role="group"
        aria-label="Map zoom"
        className="absolute right-4 bottom-4 flex gap-1 rounded-control border border-border bg-surface p-1 shadow-1"
      >
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Zoom in"
          title="Zoom in"
          onClick={() => changeZoom(1)}
          disabled={scale >= MAX_ZOOM}
        >
          <ZoomIn aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Zoom out"
          title="Zoom out"
          onClick={() => changeZoom(-1)}
          disabled={scale <= minZoom}
        >
          <ZoomOut aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Fit map"
          title="Fit map"
          onClick={() => setZoom("fit")}
        >
          <Maximize aria-hidden="true" />
        </Button>
      </div>
      <p role="status" className="sr-only">
        Map zoom {Math.round(scale * 100)}%
      </p>
    </div>
  );
}
