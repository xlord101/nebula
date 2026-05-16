/**
 * topology.js — Manages the three topology layouts and animates transitions
 */

export const TOPOLOGY_META = {
  centralized: {
    name: "CENTRALIZED",
    description: "Everything orbits a single core idea — the gravitational center of your thinking. All other notes radiate outward by semantic distance.",
    question: "What is the one idea everything else connects back to?",
  },
  decentralized: {
    name: "DECENTRALIZED",
    description: "Notes cluster into topic hubs arranged in space. Each hub is a theme; notes within it orbit their local center.",
    question: "What are my major themes, and which ideas bridge between them?",
  },
  distributed: {
    name: "DISTRIBUTED",
    description: "No center, no hierarchy. Every note finds its natural position from semantic similarity alone — pure peer-to-peer topology.",
    question: "What hidden structure emerges without imposing any order?",
  },
};

export class TopologyManager {
  constructor(graphData, nodeMeshes, edgeManager) {
    this.graphData = graphData;
    this.nodeMeshes = nodeMeshes;        // Map<id, THREE.Mesh>
    this.edgeManager = edgeManager;
    this.currentTopology = 'centralized';
    this.isAnimating = false;
    this.lerpFactor = 0;
    this.lerpTargets = new Map();        // Map<id, THREE.Vector3>
    this.lerpSources = new Map();        // Map<id, THREE.Vector3>
    this.LERP_DURATION = 1800;           // ms
    this.lerpStart = 0;
  }

  async switchTo(topologyName) {
    if (topologyName === this.currentTopology) return;
    if (this.isAnimating) return;

    this.isAnimating = true;
    this.currentTopology = topologyName;

    // Flash effect
    const flash = document.getElementById('transition-flash');
    if (flash) {
      flash.classList.add('flash');
      setTimeout(() => flash.classList.remove('flash'), 150);
    }

    // Record source positions
    this.nodeMeshes.forEach((mesh, id) => {
      this.lerpSources.set(id, mesh.position.clone());
    });

    // Set target positions from graph data
    const nodes = this.graphData.nodes;
    nodes.forEach(node => {
      const pos = node.positions[topologyName];
      this.lerpTargets.set(node.id, { x: pos[0], y: pos[1], z: pos[2] });
    });

    // Animate
    this.lerpStart = performance.now();
    await this._animateLerp();
    this.isAnimating = false;

    // Rebuild edges for new topology
    this.edgeManager.rebuild(topologyName);
  }

  _animateLerp() {
    return new Promise(resolve => {
      const tick = (now) => {
        const elapsed = now - this.lerpStart;
        const t = Math.min(elapsed / this.LERP_DURATION, 1.0);
        const eased = this._easeInOutCubic(t);

        this.nodeMeshes.forEach((mesh, id) => {
          const src = this.lerpSources.get(id);
          const tgt = this.lerpTargets.get(id);
          if (!src || !tgt) return;
          mesh.position.x = src.x + (tgt.x - src.x) * eased;
          mesh.position.y = src.y + (tgt.y - src.y) * eased;
          mesh.position.z = src.z + (tgt.z - src.z) * eased;
        });

        if (t < 1.0) {
          requestAnimationFrame(tick);
        } else {
          resolve();
        }
      };
      requestAnimationFrame(tick);
    });
  }

  _easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }
}
