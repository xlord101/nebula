/**
 * ui.js — HUD updates: mode name, description, node panel
 */
import { TOPOLOGY_META } from './topology.js';

export class UIManager {
  constructor() {
    this.modeNameEl       = document.getElementById('mode-name');
    this.modeDescEl       = document.getElementById('mode-description');
    this.statusEl         = document.getElementById('status-text');
    this.nodePanelEl      = document.getElementById('node-panel');
    this.npClusterEl      = document.getElementById('np-cluster');
    this.npTextEl         = document.getElementById('np-text');
    this.loadingScreen    = document.getElementById('loading-screen');
    this.loaderBar        = document.getElementById('loader-bar');
    this.loaderStatus     = document.getElementById('loader-status');

    this._panelTimeout = null;
  }

  setTopology(name) {
    const meta = TOPOLOGY_META[name];
    if (!meta) return;

    this.modeNameEl.style.opacity = 0;
    this.modeDescEl.style.opacity = 0;

    setTimeout(() => {
      this.modeNameEl.textContent = meta.name;
      this.modeDescEl.innerHTML =
        `<p style="margin-bottom:6px">${meta.description}</p>` +
        `<p style="color:rgba(130,200,255,0.6);font-size:10px;font-style:italic">${meta.question}</p>`;
      this.modeNameEl.style.opacity = 1;
      this.modeDescEl.style.opacity = 1;
    }, 200);

    // Update sidebar buttons
    ['1','2','3'].forEach(n => document.getElementById(`btn-${n}`)?.classList.remove('active'));
    const idx = { centralized: '1', decentralized: '2', distributed: '3' }[name];
    document.getElementById(`btn-${idx}`)?.classList.add('active');
  }

  setStatus(text) {
    if (this.statusEl) this.statusEl.textContent = text;
  }

  showNode(node) {
    if (this._panelTimeout) clearTimeout(this._panelTimeout);
    if (!node) {
      this.hideNode();
      return;
    }
    this.npClusterEl.textContent = `[ ${node.cluster_label || 'NODE'} ]`;
    this.npTextEl.textContent = node.text;
    this.nodePanelEl.classList.remove('hidden');
  }

  hideNode() {
    this._panelTimeout = setTimeout(() => {
      this.nodePanelEl.classList.add('hidden');
    }, 1200);
  }

  setLoader(percent, statusText) {
    if (this.loaderBar) this.loaderBar.style.width = `${percent}%`;
    if (this.loaderStatus) this.loaderStatus.textContent = statusText;
  }

  hideLoader() {
    if (this.loadingScreen) {
      this.loadingScreen.classList.add('fade-out');
      setTimeout(() => {
        this.loadingScreen.style.display = 'none';
      }, 900);
    }
  }
}
