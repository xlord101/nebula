/**
 * gesture.js — MediaPipe Hands integration for Three.js camera control
 * 
 * Gestures:
 *   - Open palm (5 fingers spread)  → pan camera left/right/up/down
 *   - Index finger up               → fly forward/backward
 *   - Pinch (thumb + index close)   → zoom / select nearest node
 *   - Two-finger swipe left/right   → switch topology
 */

import * as THREE from 'three';

export class GestureController {
  constructor(webcamVideo, canvasEl, camera, controls, onSwitchTopology, onSelectNode, onMoveCursor) {
    this.video = webcamVideo;
    this.canvas = canvasEl;
    this.camera = camera;
    this.controls = controls;
    this.onSwitchTopology = onSwitchTopology;
    this.onSelectNode = onSelectNode;
    this.onMoveCursor = onMoveCursor;

    this.active = false;
    this.hands = null;
    this.mpCamera = null;

    this.gesture = 'none';
    this.prevGesture = 'none';
    this.handX = 0.5;
    this.handY = 0.5;
    this.prevHandX = 0.5;
    this.prevHandY = 0.5;
    
    // Joystick anchors
    this.anchorX = 0.5;
    this.anchorY = 0.5;

    // Camera control state
    this.panSpeed = 4.0;
    this.flySpeed = 0.5;

    // Topology switch debounce
    this.lastTopoSwitch = 0;
    this.topoSwitchCooldown = 1500;

    // Topology holding logic
    this.peaceStartTime = null;
    this.topologies = ['centralized', 'decentralized', 'distributed'];
    this.currentTopoIdx = 0;

    this._setupCanvas();
  }

  _setupCanvas() {
    this.ctx = this.canvas.getContext('2d');
  }

  async start() {
    if (this.active) return;

    // Start webcam
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 } }
      });
      this.video.srcObject = stream;
      this.video.classList.remove('hidden');
    } catch (e) {
      console.warn('Webcam access denied:', e);
      document.getElementById('gesture-text').textContent = 'WEBCAM DENIED';
      return;
    }

    // Init MediaPipe Hands
    this.hands = new Hands({
      locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1646424915/${file}`
    });
    this.hands.setOptions({
      maxNumHands: 1,
      modelComplexity: 1,
      minDetectionConfidence: 0.7,
      minTrackingConfidence: 0.6,
    });
    this.hands.onResults(this._onHandResults.bind(this));

    // MediaPipe camera source
    this.mpCamera = new Camera(this.video, {
      onFrame: async () => {
        await this.hands.send({ image: this.video });
      },
      width: 1280,
      height: 720,
    });
    await this.mpCamera.start();

    this.active = true;
    document.getElementById('gesture-text').textContent = 'HANDS ACTIVE';
    document.getElementById('gesture-icon').textContent = '🖐';
    console.log('✓ MediaPipe Hands active');
  }

  stop() {
    if (this.mpCamera) this.mpCamera.stop();
    if (this.video.srcObject) {
      this.video.srcObject.getTracks().forEach(t => t.stop());
      this.video.srcObject = null;
    }
    this.video.classList.add('hidden');
    this.active = false;
    document.getElementById('gesture-text').textContent = 'WEBCAM OFF';
    document.getElementById('gesture-icon').textContent = '✋';
  }

  toggle() {
    if (this.active) this.stop();
    else this.start();
  }

  _onHandResults(results) {
    // Resize canvas to match video
    this.canvas.width = this.video.videoWidth || window.innerWidth;
    this.canvas.height = this.video.videoHeight || window.innerHeight;

    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    if (!results.multiHandLandmarks || results.multiHandLandmarks.length === 0) {
      this.gesture = 'none';
      document.getElementById('gesture-text').textContent = 'SCANNING...';
      return;
    }

    const landmarks = results.multiHandLandmarks[0];

    // Draw hand skeleton
    drawConnectors(this.ctx, landmarks, HAND_CONNECTIONS, { color: 'rgba(130, 200, 255, 0.5)', lineWidth: 1.5 });
    drawLandmarks(this.ctx, landmarks, { color: 'rgba(255, 255, 255, 0.8)', lineWidth: 1, radius: 3 });

    // Draw index finger tip glow
    const tip = landmarks[8]; // index finger tip
    const x = tip.x * this.canvas.width;
    const y = tip.y * this.canvas.height;
    const grd = this.ctx.createRadialGradient(x, y, 0, x, y, 18);
    grd.addColorStop(0, 'rgba(130, 200, 255, 0.9)');
    grd.addColorStop(1, 'rgba(130, 200, 255, 0)');
    this.ctx.fillStyle = grd;
    this.ctx.beginPath();
    this.ctx.arc(x, y, 18, 0, Math.PI * 2);
    this.ctx.fill();

    // Track hand position (use wrist landmark = 0 for orbiting)
    this.prevHandX = this.handX;
    this.prevHandY = this.handY;
    this.handX = landmarks[0].x;
    this.handY = landmarks[0].y;

    // Track index tip position for selection cursor (NDC coordinates)
    // Canvas is horizontally flipped, so map X inversely
    const nx = -(tip.x * 2 - 1);
    const ny = -(tip.y * 2 - 1);
    if (this.onMoveCursor) {
      this.onMoveCursor(nx, ny);
    }

    // Classify gesture
    this.prevGesture = this.gesture;
    this.gesture = this._classifyGesture(landmarks);

    // If gesture changes to an active control, set the anchor
    // This stops it from moving on its own – you must move your hand AWAY from where you started the gesture
    if (this.gesture !== this.prevGesture && (this.gesture === 'open' || this.gesture === 'point')) {
      this.anchorX = this.handX;
      this.anchorY = this.handY;
    }

    // Single-shot event triggers
    if (this.gesture === 'pinch' && this.prevGesture !== 'pinch') {
      if (this.onSelectNode) this.onSelectNode();
    }

    // Update HUD
    const gestureLabels = {
      'none':    'SCANNING...',
      'open':    'PALM — PANNING',
      'point':   'INDEX — FLYING',
      'pinch':   'PINCH — SELECT',
      'peace':   'PEACE — HOLD TO SWITCH',
      'fist':    'FIST — LOCKED',
    };
    document.getElementById('gesture-text').textContent = gestureLabels[this.gesture] || this.gesture.toUpperCase();

    // Topology switch via holding peace sign
    if (this.gesture === 'peace') {
      if (!this.peaceStartTime) {
        this.peaceStartTime = Date.now();
      } else {
        const dt = Date.now() - this.peaceStartTime;
        if (dt > 1000 && Date.now() - this.lastTopoSwitch > this.topoSwitchCooldown) {
          this.lastTopoSwitch = Date.now();
          this.currentTopoIdx = (this.currentTopoIdx + 1) % 3;
          this.onSwitchTopology(this.topologies[this.currentTopoIdx]);
          // We don't reset peaceStartTime so users can just keep holding it to auto-cycle
        }
      }
    } else {
      this.peaceStartTime = null;
    }
  }

  _classifyGesture(lm) {
    const WRIST = 0, THUMB_TIP = 4, INDEX_MCP = 5, INDEX_TIP = 8;
    const MID_TIP = 12, RING_TIP = 16, PINKY_TIP = 20;
    const MID_MCP = 9, RING_MCP = 13, PINKY_MCP = 17;

    const dist = (a, b) => Math.sqrt((lm[a].x - lm[b].x) ** 2 + (lm[a].y - lm[b].y) ** 2);
    
    // Rotation invariant extended check
    const extended = (tip, mcp) => dist(WRIST, tip) > dist(WRIST, mcp) * 1.15;

    const indexUp  = extended(INDEX_TIP, INDEX_MCP);
    const midUp    = extended(MID_TIP, MID_MCP);
    const ringUp   = extended(RING_TIP, RING_MCP);
    const pinkyUp  = extended(PINKY_TIP, PINKY_MCP);

    // Pinch: thumb + index close
    if (dist(THUMB_TIP, INDEX_TIP) < 0.06 && !midUp && !ringUp && !pinkyUp) return 'pinch';

    // Peace: index + middle up, others down
    if (indexUp && midUp && !ringUp && !pinkyUp) return 'peace';

    // Point: only index up
    if (indexUp && !midUp && !ringUp && !pinkyUp) return 'point';

    // Open palm: all fingers up
    if (indexUp && midUp && ringUp && pinkyUp) return 'open';

    // Fist: nothing extended
    if (!indexUp && !midUp && !ringUp && !pinkyUp) return 'fist';

    return 'none';
  }

  /**
   * Called from animation loop to apply gesture → camera movement
   */
  applyToCamera(delta) {
    if (!this.active || this.gesture === 'none' || this.gesture === 'fist') return;

    // Use hand position relative to the anchor point set when the gesture started
    const hx = this.handX - this.anchorX;
    const hy = this.handY - this.anchorY;

    // Ensure we don't drift on small movements (deadzone)
    const deadzone = 0.06;

    if (this.gesture === 'open') {
      // Rotate around the currently focused graph explicitly
      let speedX = 0;
      let speedY = 0;
      if (Math.abs(hx) > deadzone) speedX = Math.sign(hx) * (Math.abs(hx) - deadzone) * 2.5;
      if (Math.abs(hy) > deadzone) speedY = Math.sign(hy) * (Math.abs(hy) - deadzone) * 2.5;

      if (speedX !== 0 || speedY !== 0) {
        // We orbit around OrbitControls target
        const offset = this.camera.position.clone().sub(this.controls.target);
        
        if (speedX !== 0) {
          offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), -speedX * delta);
        }
        if (speedY !== 0) {
          // Calculate right vector to rotate up/down
          const right = new THREE.Vector3().crossVectors(this.camera.up, offset).normalize();
          offset.applyAxisAngle(right, -speedY * delta);
        }

        this.camera.position.copy(this.controls.target).add(offset);
      }
    } else if (this.gesture === 'point') {
      // Fly: Zoom in/out based on vertical hand movement
      let speedZ = 0;
      if (Math.abs(hy) > deadzone) speedZ = Math.sign(hy) * (Math.abs(hy) - deadzone) * 15.0;

      if (speedZ !== 0) {
        const offset = this.camera.position.clone().sub(this.controls.target);
        const dist = offset.length();
        const newDist = Math.max(this.controls.minDistance, Math.min(this.controls.maxDistance, dist + speedZ * delta));
        offset.setLength(newDist);
        this.camera.position.copy(this.controls.target).add(offset);
      }
    }
  }
}
