/**
 * app.js — Main Three.js application
 * Topologies of Thoughts — 3D Semantic Idea Network
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { TopologyManager, TOPOLOGY_META } from './topology.js';
import { GestureController } from './gesture.js';
import { UIManager } from './ui.js';

// ─── CONSTANTS ──────────────────────────────────────────────────────────────
const NODE_RADIUS      = 0.06;
const HUB_RADIUS_VIZ   = 0.15;
const CENTER_RADIUS    = 0.12;
const NODE_COLOR       = 0xffffff;
const HUB_COLOR        = 0x82c8ff;
const CENTER_COLOR     = 0xffffff;
const EDGE_COLOR       = 0x6688aa; // Brighter blue/gray
const EDGE_OPACITY     = 0.40;     // Increased opacity for better visibility
const BLOOM_STRENGTH   = 0.9;     // Reduced to make text more readable
const BLOOM_RADIUS_B   = 0.4;
const BLOOM_THRESHOLD  = 0.2;
const LABEL_MAX_DIST   = 35;      // Increased label render distance
const AUTO_ROTATE_SPEED = 0.15;

// ─── STATE ───────────────────────────────────────────────────────────────────
let scene, camera, renderer, composer, controls;
let nodeMeshes = new Map();      // id → THREE.Mesh
let hubMeshes  = new Map();      // hub_id → THREE.Mesh
let edgeLines  = null;
let labelEls   = new Map();      // id → HTMLElement

let graphData  = null;
let topoManager = null;
let gestureCtrl = null;
let uiManager   = null;

let clock = new THREE.Clock();
let raycaster = new THREE.Raycaster();
let mouse = new THREE.Vector2();
let currentTopology = 'centralized';
let hoveredNodeId = null;
let autoRotate = true;

let focusTarget = new THREE.Vector3(0, 0, 0);
let gestureCursorEl = null;

// ─── INIT ────────────────────────────────────────────────────────────────────
async function init() {
  uiManager = new UIManager();
  uiManager.setLoader(5, 'Setting up scene...');

  setupScene();
  uiManager.setLoader(15, 'Loading graph data...');

  try {
    graphData = await loadData();
  } catch (e) {
    uiManager.setLoader(100, '⚠ Could not load data/nodes.json — run the Python pipeline first!');
    console.error('Failed to load graph data:', e);
    // Load demo data so viewer still works
    graphData = generateDemoData();
  }

  uiManager.setLoader(50, 'Building 3D graph...');
  buildGraph();

  uiManager.setLoader(75, 'Initialising gesture tracking...');
  setupGestures();

  uiManager.setLoader(90, 'Starting animation loop...');
  setupInteractions();
  uiManager.setTopology('centralized');
  animate();

  uiManager.setLoader(100, 'Ready.');
  setTimeout(() => uiManager.hideLoader(), 600);
}

// ─── SCENE SETUP ─────────────────────────────────────────────────────────────
function setupScene() {
  // Scene
  scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x000000, 0.04);

  // Camera
  const w = window.innerWidth, h = window.innerHeight;
  camera = new THREE.PerspectiveCamera(60, w / h, 0.01, 200);
  camera.position.set(0, 0, 12);

  // Renderer
  const canvas = document.getElementById('three-canvas');
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setSize(w, h);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(0x000000, 0);  // transparent so webcam shows through
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.2;

  // Orbit controls (mouse drag to orbit)
  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.enablePan = true;
  controls.minDistance = 1;
  controls.maxDistance = 120; // Increased max distance
  controls.autoRotate = true;
  controls.autoRotateSpeed = AUTO_ROTATE_SPEED;

  // Post-processing: Bloom
  composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));

  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(w, h),
    BLOOM_STRENGTH,
    BLOOM_RADIUS_B,
    BLOOM_THRESHOLD
  );
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());

  // Resize handler
  window.addEventListener('resize', () => {
    const w = window.innerWidth, h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    composer.setSize(w, h);
  });

  // Add transition flash element
  const flash = document.createElement('div');
  flash.id = 'transition-flash';
  document.body.appendChild(flash);

  // Add Gesture cursor
  gestureCursorEl = document.createElement('div');
  gestureCursorEl.style.cssText = `
    position: fixed; width: 22px; height: 22px; border-radius: 50%;
    border: 2px solid var(--accent); background: rgba(130, 200, 255, 0.15);
    pointer-events: none; z-index: 9999; transform: translate(-50%, -50%);
    transition: opacity 0.2s; opacity: 0; box-shadow: 0 0 10px var(--accent-glow);
  `;
  document.body.appendChild(gestureCursorEl);
}

// ─── DATA LOADING ────────────────────────────────────────────────────────────
async function loadData() {
  const [nodesResp, edgesResp] = await Promise.all([
    fetch('data/nodes.json'),
    fetch('data/edges.json'),
  ]);
  if (!nodesResp.ok) throw new Error('nodes.json not found');
  const nodes = await nodesResp.json();
  const edges = await edgesResp.json();

  // Scale up the coordinates to prevent clusters from overlapping
  const SPACING_SCALE = 3.0;
  
  nodes.nodes.forEach(n => {
     for (const key in n.positions) {
       n.positions[key][0] *= SPACING_SCALE;
       n.positions[key][1] *= SPACING_SCALE;
       n.positions[key][2] *= SPACING_SCALE;
     }
  });

  if (nodes.hubs) {
    nodes.hubs.forEach(h => {
       h.position[0] *= SPACING_SCALE;
       h.position[1] *= SPACING_SCALE;
       h.position[2] *= SPACING_SCALE;
    });
  }

  return { ...nodes, edges };
}

// Demo data when pipeline hasn't run yet
function generateDemoData() {
  const topics = [
    "Attention Mechanism", "Transformer Architecture", "Emergent Behavior",
    "Scaling Laws", "RLHF", "RAG", "Vector Embeddings", "Knowledge Distillation",
    "Mixture of Experts", "Chain-of-Thought", "In-Context Learning", "Fine-Tuning",
    "Neural Scaling", "Diffusion Models", "Contrastive Learning", "Generalization",
    "Hallucination", "Latent Space", "Tokenization", "Positional Encoding",
    "Zero-Shot", "Few-Shot", "Constitutional AI", "Multimodal Models",
    "Sparse Attention", "Reward Hacking", "Feature Importance", "Continual Learning",
    "Adversarial Examples", "Mechanistic Interpretability", "Activation Functions",
    "Gradient Descent", "Overfitting", "Pre-training", "Softmax",
    "Cross-Entropy Loss", "Batch Normalization", "Dropout", "Agent Frameworks",
    "Graph Neural Networks",
  ];

  const nodes = topics.map((text, i) => {
    const a = (i / topics.length) * Math.PI * 2;
    const b = Math.acos(2 * (i / topics.length) - 1);
    const r = 5;
    return {
      id: i, text,
      cluster: Math.floor(i / 7),
      cluster_label: ['Architecture', 'Training', 'Learning', 'Safety', 'Methods', 'Applications'][Math.floor(i / 7)],
      is_center: i === 0,
      positions: {
        centralized: i === 0 ? [0,0,0] : [r*Math.sin(b)*Math.cos(a)*0.8, r*Math.sin(b)*Math.sin(a)*0.8, r*Math.cos(b)*0.8],
        decentralized: [
          4*Math.cos(Math.floor(i/7)*1.05)*1.5 + 1.5*Math.cos(a*3),
          4*Math.sin(Math.floor(i/7)*1.05)*1.5 + 1.5*Math.sin(a*3),
          (i%3 - 1) * 0.8,
        ],
        distributed: [
          (Math.random()-0.5)*8, (Math.random()-0.5)*8, (Math.random()-0.5)*8
        ],
      }
    };
  });

  const edges = {
    centralized: nodes.slice(1).map(n => ({ source: 0, target: n.id, weight: 0.5 })),
    decentralized: nodes.slice(1).map((n, i) => ({ source: Math.floor(n.id/7)*7, target: n.id, weight: 0.6 })),
    distributed: nodes.map((n, i) => ({ source: i, target: (i+1)%nodes.length, weight: 0.4 })),
  };

  return {
    nodes, hubs: [], edges,
    meta: { center_index: 0, n_clusters: 6, cluster_labels: {} }
  };
}

// ─── BUILD GRAPH ─────────────────────────────────────────────────────────────
function buildGraph() {
  const { nodes, hubs, edges, meta } = graphData;

  // Shared geometries
  const nodeGeo = new THREE.SphereGeometry(NODE_RADIUS, 8, 6);
  const hubGeo  = new THREE.SphereGeometry(HUB_RADIUS_VIZ, 10, 8);
  const centerGeo = new THREE.SphereGeometry(CENTER_RADIUS, 12, 10);

  // Materials
  const nodeMat   = new THREE.MeshBasicMaterial({ color: NODE_COLOR });
  const hubMat    = new THREE.MeshBasicMaterial({ color: HUB_COLOR });
  const centerMat = new THREE.MeshBasicMaterial({ color: CENTER_COLOR });

  // Regular nodes
  nodes.forEach(node => {
    const geo = node.is_center ? centerGeo : nodeGeo;
    const mat = node.is_center ? centerMat : nodeMat;
    const mesh = new THREE.Mesh(geo, mat.clone());
    const pos = node.positions['centralized'];
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.userData = { nodeId: node.id, nodeData: node };
    scene.add(mesh);
    nodeMeshes.set(node.id, mesh);

    // Label
    createLabel(node.id, node.text, node.is_center, false);
  });

  // Hub nodes
  if (hubs && hubs.length > 0) {
    hubs.forEach(hub => {
      const mesh = new THREE.Mesh(hubGeo, hubMat.clone());
      const pos = hub.position;
      mesh.position.set(pos[0], pos[1], pos[2]);
      mesh.userData = { hubId: hub.id, hubData: hub };
      mesh.visible = false; // Hidden in centralized/distributed
      scene.add(mesh);
      hubMeshes.set(hub.id, mesh);
      createLabel(hub.id, hub.text, false, true);
    });
  }

  // Build edges
  buildEdges('centralized');

  // Setup topology manager
  const edgeManager = { rebuild: (topology) => buildEdges(topology) };
  topoManager = new TopologyManager(graphData, nodeMeshes, edgeManager);

  uiManager.setStatus('GRAPH LOADED — ' + nodes.length + ' NODES');
}

function createLabel(id, text, isCenter, isHub) {
  const el = document.createElement('div');
  el.className = 'node-label' + (isCenter ? ' center-label' : '') + (isHub ? ' hub-label' : '');
  el.textContent = isHub ? `[ ${text} ]` : (text.length > 50 ? text.slice(0, 47) + '…' : text);
  el.id = `label-${id}`;
  document.getElementById('label-layer').appendChild(el);
  labelEls.set(id, el);
}

function buildEdges(topology) {
  // Remove old edges
  if (edgeLines) {
    scene.remove(edgeLines);
    edgeLines.geometry.dispose();
    edgeLines.material.dispose();
    edgeLines = null;
  }

  const edges = graphData.edges[topology] || [];
  const positions = [];

  edges.forEach(edge => {
    let srcMesh, tgtMesh;

    // Hub edges use hub node positions
    if (typeof edge.source === 'string' && edge.source.startsWith('hub_')) {
      srcMesh = hubMeshes.get(edge.source);
    } else {
      srcMesh = nodeMeshes.get(edge.source);
    }
    tgtMesh = nodeMeshes.get(edge.target);

    if (srcMesh && tgtMesh) {
      positions.push(
        srcMesh.position.x, srcMesh.position.y, srcMesh.position.z,
        tgtMesh.position.x, tgtMesh.position.y, tgtMesh.position.z
      );
    }
  });

  if (positions.length === 0) return;

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const mat = new THREE.LineBasicMaterial({
    color: EDGE_COLOR,
    transparent: true,
    opacity: EDGE_OPACITY,
    depthWrite: false,
  });
  edgeLines = new THREE.LineSegments(geo, mat);
  scene.add(edgeLines);

  // Show/hide hub nodes
  hubMeshes.forEach((mesh, id) => {
    mesh.visible = topology === 'decentralized';
    const label = labelEls.get(id);
    if (label) label.style.display = topology === 'decentralized' ? 'block' : 'none';
  });
}

// Update edge positions during LERP animation
function updateEdgePositions() {
  if (!edgeLines || !graphData) return;

  const edges = graphData.edges[currentTopology] || [];
  const positions = edgeLines.geometry.attributes.position;
  let idx = 0;

  edges.forEach(edge => {
    let srcMesh, tgtMesh;
    if (typeof edge.source === 'string' && edge.source.startsWith('hub_')) {
      srcMesh = hubMeshes.get(edge.source);
    } else {
      srcMesh = nodeMeshes.get(edge.source);
    }
    tgtMesh = nodeMeshes.get(edge.target);

    if (srcMesh && tgtMesh && idx + 6 <= positions.count * 3) {
      positions.array[idx++] = srcMesh.position.x;
      positions.array[idx++] = srcMesh.position.y;
      positions.array[idx++] = srcMesh.position.z;
      positions.array[idx++] = tgtMesh.position.x;
      positions.array[idx++] = tgtMesh.position.y;
      positions.array[idx++] = tgtMesh.position.z;
    }
  });

  edgeLines.geometry.attributes.position.needsUpdate = true;
}

// ─── LABEL PROJECTION ────────────────────────────────────────────────────────
function updateLabels() {
  const w = window.innerWidth, h = window.innerHeight;
  const camDist = camera.position.length();

  labelEls.forEach((el, id) => {
    let mesh;
    if (typeof id === 'string') {
      mesh = hubMeshes.get(id);
    } else {
      mesh = nodeMeshes.get(id);
    }
    if (!mesh || !mesh.visible) { el.style.display = 'none'; return; }

    // Project 3D → 2D screen coords
    const pos = mesh.position.clone();
    const dist = camera.position.distanceTo(pos);

    if (dist > LABEL_MAX_DIST) {
      el.style.opacity = 0;
      return;
    }

    pos.project(camera);
    const x = (pos.x * 0.5 + 0.5) * w;
    const y = (1 - (pos.y * 0.5 + 0.5)) * h;

    // Behind camera check
    if (pos.z > 1) { el.style.opacity = 0; return; }

    el.style.display = 'block';
    el.style.left = x + 10 + 'px';
    el.style.top  = y + 'px';
    el.style.opacity = Math.max(0, 1 - (dist / LABEL_MAX_DIST));
  });
}

// ─── GESTURE SETUP ───────────────────────────────────────────────────────────
function setupGestures() {
  const webcam = document.getElementById('webcam');
  const mpCanvas = document.getElementById('mp-canvas');

  gestureCtrl = new GestureController(
    webcam, mpCanvas, camera, controls,
    (topology) => switchTopology(topology),  // onSwitchTopology
    () => selectHoveredNode(),               // onSelectNode
    (nx, ny) => updateGestureCursor(nx, ny)  // onMoveCursor
  );

  // Toggle gesture on gesture HUD click
  document.getElementById('hud-gesture').addEventListener('click', () => {
    gestureCtrl.toggle();
  });
}

// ─── INTERACTIONS ────────────────────────────────────────────────────────────
function setupInteractions() {
  // Keyboard topology switching
  window.addEventListener('keydown', (e) => {
    if (e.key === '1') switchTopology('centralized');
    if (e.key === '2') switchTopology('decentralized');
    if (e.key === '3') switchTopology('distributed');
    if (e.key === ' ') { controls.autoRotate = !controls.autoRotate; }
  });

  // Mouse hover for node info
  window.addEventListener('mousemove', (e) => {
    mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
    mouse.y = -(e.clientY / window.innerHeight) * 2 + 1;
    checkHover();
  });

  // Expose switchTopology globally for HTML buttons
  window.switchTopology = switchTopology;
}

function checkHover() {
  raycaster.setFromCamera(mouse, camera);
  const meshes = [...nodeMeshes.values()];
  const intersects = raycaster.intersectObjects(meshes);

  if (intersects.length > 0) {
    const mesh = intersects[0].object;
    const nodeData = mesh.userData.nodeData;
    if (nodeData && nodeData.id !== hoveredNodeId) {
      hoveredNodeId = nodeData.id;
      uiManager.showNode(nodeData);
    }
  } else {
    if (hoveredNodeId !== null) {
      hoveredNodeId = null;
      uiManager.hideNode();
    }
  }
}

function updateGestureCursor(nx, ny) {
  // Smooth out jitter for the visual cursor
  mouse.x = THREE.MathUtils.lerp(mouse.x, nx, 0.4);
  mouse.y = THREE.MathUtils.lerp(mouse.y, ny, 0.4);
    
  const sx = (mouse.x * 0.5 + 0.5) * window.innerWidth;
  const sy = (1 - (mouse.y * 0.5 + 0.5)) * window.innerHeight;
  gestureCursorEl.style.left = sx + 'px';
  gestureCursorEl.style.top = sy + 'px';
  gestureCursorEl.style.opacity = 1;
    
  checkHover();
}

function selectHoveredNode() {
  if (hoveredNodeId !== null) {
    let mesh = nodeMeshes.get(hoveredNodeId);
    if (!mesh) mesh = hubMeshes.get(hoveredNodeId);
    if (mesh) {
       focusTarget.copy(mesh.position);
       const txt = mesh.userData.nodeData ? mesh.userData.nodeData.text : mesh.userData.hubData.text;
       uiManager.setStatus(`LOCKED: ${txt.toUpperCase()}`);
    }
  } else {
    focusTarget.set(0, 0, 0);
    uiManager.setStatus(`FOCUS RESET`);
  }
}

async function switchTopology(name) {
  if (!topoManager || name === currentTopology) return;
  currentTopology = name;
  uiManager.setTopology(name);
  focusTarget.set(0, 0, 0);
  await topoManager.switchTo(name);
}

// ─── ANIMATION LOOP ──────────────────────────────────────────────────────────
function animate() {
  requestAnimationFrame(animate);

  const delta = clock.getDelta();
  const time = clock.elapsedTime;

  // Apply gesture camera control
  if (gestureCtrl) gestureCtrl.applyToCamera(delta);
  if (gestureCtrl && !gestureCtrl.active && gestureCursorEl) {
      gestureCursorEl.style.opacity = 0;
  }

  // Smooth focus translation
  controls.target.lerp(focusTarget, 0.08);

  // Subtle node pulse/breathe
  nodeMeshes.forEach((mesh, id) => {
    const node = mesh.userData.nodeData;
    if (node && node.is_center) {
      const s = 1 + 0.15 * Math.sin(time * 2.5);
      mesh.scale.setScalar(s);
    } else {
      const s = 1 + 0.05 * Math.sin(time * 1.8 + id * 0.3);
      mesh.scale.setScalar(s);
    }
  });

  // Hub nodes breathe
  hubMeshes.forEach((mesh) => {
    const s = 1 + 0.08 * Math.sin(time * 1.2);
    mesh.scale.setScalar(s);
  });

  // Update edge geometry to follow node positions during lerp
  updateEdgePositions();

  // Update label positions
  updateLabels();

  controls.update();
  composer.render();
}

// ─── START ───────────────────────────────────────────────────────────────────
init().catch(console.error);
