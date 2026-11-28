import cytoscape from "cytoscape";
import fcose from "cytoscape-fcose";

cytoscape.use(fcose);

/** Stable starting positions and no animation; coupling pulls strong dependencies closer. */
export const dependencyLayout: fcose.FcoseLayoutOptions = {
  name: "fcose",
  quality: "proof",
  randomize: false,
  animate: false,
  fit: false,
  packComponents: false,
  nodeDimensionsIncludeLabels: true,
  nodeRepulsion: () => 9000,
  idealEdgeLength: (edge: cytoscape.EdgeSingular) => {
    const weight = Number(edge.data("source_files")) || 1;
    return Math.max(70, 220 / Math.sqrt(weight));
  },
  numIter: 2500,
};
