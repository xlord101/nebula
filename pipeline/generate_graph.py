"""
Topologies of Thoughts — Graph Generator
=========================================
Reads notes.txt → generates embeddings → builds 3 topology layouts → exports JSON
"""

import json
import math
import os
import sys
import numpy as np
from pathlib import Path

# ─── CONFIG ──────────────────────────────────────────────────────────────────
GEMINI_API_KEY = "AIzaSyChcevtcEVj6v7DiFSZbCxO96j1pTKW9xo"
NOTES_FILE = Path(__file__).parent / "notes.txt"
OUTPUT_DIR = Path(__file__).parent / "output"
OUTPUT_DIR.mkdir(exist_ok=True)

N_CLUSTERS = 6          # Decentralized topology: number of theme hubs
KNN_NEIGHBORS = 3       # Distributed topology: connections per node
SPHERE_RADIUS = 4.0     # Centralized: radius of surrounding sphere
HUB_RADIUS = 5.0        # Decentralized: radius placing hub nodes
ORBIT_RADIUS = 1.8      # Decentralized: radius of notes orbiting hubs


# ─── STEP 1: LOAD NOTES ──────────────────────────────────────────────────────
def load_notes(path: Path) -> list[str]:
    notes = [line.strip() for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    print(f"✓ Loaded {len(notes)} notes")
    return notes


# ─── STEP 2: EMBED NOTES ─────────────────────────────────────────────────────
def embed_notes(notes: list[str]) -> np.ndarray:
    print("⏳ Loading sentence-transformer model...")
    from sentence_transformers import SentenceTransformer
    model = SentenceTransformer("all-MiniLM-L6-v2")
    print("⏳ Embedding notes...")
    embeddings = model.encode(notes, show_progress_bar=True, normalize_embeddings=True)
    print(f"✓ Embeddings shape: {embeddings.shape}")
    return embeddings


# ─── STEP 3: UMAP → 3D ───────────────────────────────────────────────────────
def reduce_to_3d(embeddings: np.ndarray) -> np.ndarray:
    print("⏳ Running UMAP 3D reduction...")
    import umap
    reducer = umap.UMAP(n_components=3, n_neighbors=10, min_dist=0.3, random_state=42)
    coords = reducer.fit_transform(embeddings)
    # Normalize to [-3, 3] range
    for i in range(3):
        c_min, c_max = coords[:, i].min(), coords[:, i].max()
        coords[:, i] = (coords[:, i] - c_min) / (c_max - c_min) * 6 - 3
    print(f"✓ 3D coordinates computed")
    return coords


# ─── STEP 4: COSINE SIMILARITY ───────────────────────────────────────────────
def cosine_similarity_matrix(embeddings: np.ndarray) -> np.ndarray:
    # Embeddings are already normalized, so dot product = cosine similarity
    return embeddings @ embeddings.T


# ─── STEP 5: TOPOLOGY 1 — CENTRALIZED ───────────────────────────────────────
def fibonacci_sphere_points(n: int, radius: float = 1.0) -> np.ndarray:
    """Evenly distribute n points on a sphere using Fibonacci spiral."""
    points = []
    golden_ratio = (1 + math.sqrt(5)) / 2
    for i in range(n):
        theta = math.acos(1 - 2 * (i + 0.5) / n)
        phi = 2 * math.pi * i / golden_ratio
        x = radius * math.sin(theta) * math.cos(phi)
        y = radius * math.sin(theta) * math.sin(phi)
        z = radius * math.cos(theta)
        points.append([x, y, z])
    return np.array(points)


def build_centralized(notes: list[str], embeddings: np.ndarray, sim_matrix: np.ndarray, center_idx: int) -> list[dict]:
    """All notes on sphere, distance from center = semantic distance."""
    n = len(notes)
    positions = []

    # Place center at origin
    for i in range(n):
        if i == center_idx:
            positions.append([0.0, 0.0, 0.0])
        else:
            # Semantic distance from center: 1 - similarity (higher = farther)
            dist = 1.0 - float(sim_matrix[center_idx, i])
            dist = max(0.5, min(dist, 1.0))  # clamp

            # Get direction from UMAP coords (normalized)
            sphere_pts = fibonacci_sphere_points(n, radius=SPHERE_RADIUS * dist)
            positions.append(sphere_pts[i].tolist())

    return positions


# ─── STEP 6: TOPOLOGY 2 — DECENTRALIZED ──────────────────────────────────────
def build_decentralized(notes: list[str], embeddings: np.ndarray) -> tuple[list, list[dict]]:
    """KMeans clusters on Fibonacci sphere, notes orbit their hub."""
    from sklearn.cluster import KMeans

    km = KMeans(n_clusters=N_CLUSTERS, random_state=42, n_init=10)
    labels = km.fit_predict(embeddings)

    # Place hubs on Fibonacci sphere
    hub_positions = fibonacci_sphere_points(N_CLUSTERS, radius=HUB_RADIUS)

    positions = []
    for i, note in enumerate(notes):
        cluster_id = int(labels[i])
        hub_pos = hub_positions[cluster_id]

        # Find how many notes are in this cluster
        cluster_members = np.where(labels == cluster_id)[0]
        local_idx = list(cluster_members).index(i)
        n_local = len(cluster_members)

        # Place on small sphere around hub
        orbit_pts = fibonacci_sphere_points(max(n_local, 2), radius=ORBIT_RADIUS)
        local_offset = orbit_pts[local_idx % len(orbit_pts)]
        pos = (hub_pos + local_offset).tolist()
        positions.append(pos)

    return labels.tolist(), positions, hub_positions.tolist()


# ─── STEP 7: TOPOLOGY 3 — DISTRIBUTED ────────────────────────────────────────
def build_distributed(coords_3d: np.ndarray) -> list:
    """Raw UMAP coordinates — pure peer-to-peer, no center imposed."""
    return coords_3d.tolist()


# ─── STEP 8: BUILD EDGES ─────────────────────────────────────────────────────
def build_edges(sim_matrix: np.ndarray, cluster_labels: list, n: int) -> dict:
    """Build edge sets for all 3 topologies."""
    from sklearn.neighbors import NearestNeighbors

    # Centralized edges: center → all others (threshold-filtered)
    center_idx = int(np.argmax(sim_matrix.mean(axis=1)))
    centralized_edges = []
    for i in range(n):
        if i != center_idx:
            w = float(sim_matrix[center_idx, i])
            centralized_edges.append({"source": center_idx, "target": i, "weight": round(w, 4)})

    # Decentralized edges: within-cluster similarity edges
    decentralized_edges = []
    for i in range(n):
        for j in range(i + 1, n):
            if cluster_labels[i] == cluster_labels[j]:
                w = float(sim_matrix[i, j])
                if w > 0.5:  # only strong within-cluster edges
                    decentralized_edges.append({"source": i, "target": j, "weight": round(w, 4)})
        # Hub-to-member edges (source = -cluster_id-1 for hub nodes)
        cluster_id = cluster_labels[i]
        decentralized_edges.append({"source": f"hub_{cluster_id}", "target": i, "weight": 0.7})

    # Distributed edges: KNN
    embeddings_for_knn = np.eye(n)  # placeholder; we'll use sim_matrix approach
    distributed_edges = []
    # Use sim_matrix to find top-k neighbors
    for i in range(n):
        sims = sim_matrix[i].copy()
        sims[i] = -1  # exclude self
        top_k = np.argsort(sims)[-KNN_NEIGHBORS:][::-1]
        for j in top_k:
            if i < j:  # avoid duplicates
                w = float(sim_matrix[i, j])
                distributed_edges.append({"source": i, "target": j, "weight": round(w, 4)})

    return {
        "centralized": centralized_edges,
        "decentralized": decentralized_edges,
        "distributed": distributed_edges,
    }


# ─── STEP 9: GEMINI API ───────────────────────────────────────────────────────
def get_gemini_insights(notes: list[str], cluster_labels: list) -> dict:
    """Use Gemini to find the semantic center and label clusters."""
    print("⏳ Calling Gemini API for semantic insights...")
    try:
        from google import genai
        client = genai.Client(api_key=GEMINI_API_KEY)

        # Find gravitational center
        center_prompt = f"""You are analyzing a collection of {len(notes)} notes about AI and machine learning.
Your task: identify which single note is the GRAVITATIONAL CENTER — the one concept that most other ideas connect back to.

Notes (numbered from 0):
{chr(10).join(f'{i}: {n}' for i, n in enumerate(notes))}

Reply with ONLY a JSON object: {{"center_index": <number>, "center_reason": "<one sentence why>"}}"""

        center_resp = client.models.generate_content(
            model="gemini-2.0-flash",
            contents=center_prompt
        )
        center_text = center_resp.text.strip()
        # Extract JSON from response
        import re
        json_match = re.search(r'\{.*\}', center_text, re.DOTALL)
        center_data = json.loads(json_match.group()) if json_match else {"center_index": 0, "center_reason": "Default center"}

        # Label clusters
        n_clusters = max(cluster_labels) + 1
        cluster_notes = {}
        for i, label in enumerate(cluster_labels):
            cluster_notes.setdefault(label, []).append(notes[i])

        label_prompt = f"""You are analyzing clusters of AI/ML notes.
Label each cluster with a SHORT 2-4 word theme name (like "[Attention & Transformers]" or "[Training Dynamics]").

{chr(10).join(f'Cluster {k}: {chr(10).join(f"  - {n}" for n in v[:3])}' for k, v in cluster_notes.items())}

Reply with ONLY a JSON object mapping cluster number to label:
{{"0": "Label for cluster 0", "1": "Label for cluster 1", ...}}"""

        label_resp = client.models.generate_content(
            model="gemini-2.0-flash",
            contents=label_prompt
        )
        label_text = label_resp.text.strip()
        json_match2 = re.search(r'\{.*\}', label_text, re.DOTALL)
        cluster_labels_named = json.loads(json_match2.group()) if json_match2 else {str(i): f"Cluster {i}" for i in range(n_clusters)}

        print(f"✓ Gemini: Center note = #{center_data.get('center_index', 0)}")
        print(f"✓ Gemini: Cluster labels = {cluster_labels_named}")

        return {
            "center_index": int(center_data.get("center_index", 0)),
            "center_reason": center_data.get("center_reason", ""),
            "cluster_labels": cluster_labels_named,
        }

    except Exception as e:
        print(f"⚠ Gemini API error: {e}. Using fallback values.")
        n_clusters = max(cluster_labels) + 1
        return {
            "center_index": 0,
            "center_reason": "Default semantic center",
            "cluster_labels": {str(i): f"Cluster {i}" for i in range(n_clusters)},
        }


# ─── STEP 10: EXPORT JSON ────────────────────────────────────────────────────
def export_json(
    notes, embeddings, sim_matrix,
    centralized_pos, decentralized_pos, distributed_pos,
    cluster_labels_list, hub_positions,
    edges, gemini_data
):
    center_idx = gemini_data["center_index"]
    cluster_label_map = gemini_data["cluster_labels"]

    # --- nodes.json ---
    nodes = []
    for i, note in enumerate(notes):
        cluster_id = cluster_labels_list[i]
        nodes.append({
            "id": i,
            "text": note,
            "cluster": cluster_id,
            "cluster_label": cluster_label_map.get(str(cluster_id), f"Cluster {cluster_id}"),
            "is_center": i == center_idx,
            "positions": {
                "centralized": [round(v, 4) for v in centralized_pos[i]],
                "decentralized": [round(v, 4) for v in decentralized_pos[i]],
                "distributed": [round(v, 4) for v in distributed_pos[i]],
            }
        })

    # Add hub nodes for decentralized view
    hubs = []
    for hub_id in range(N_CLUSTERS):
        hubs.append({
            "id": f"hub_{hub_id}",
            "text": cluster_label_map.get(str(hub_id), f"Cluster {hub_id}"),
            "is_hub": True,
            "cluster": hub_id,
            "position": [round(v, 4) for v in hub_positions[hub_id]],
        })

    nodes_data = {
        "nodes": nodes,
        "hubs": hubs,
        "meta": {
            "count": len(notes),
            "center_index": center_idx,
            "center_reason": gemini_data["center_reason"],
            "n_clusters": N_CLUSTERS,
            "cluster_labels": cluster_label_map,
        }
    }

    # --- edges.json ---
    edges_data = {
        "centralized": edges["centralized"],
        "decentralized": edges["decentralized"],
        "distributed": edges["distributed"],
    }

    nodes_path = OUTPUT_DIR / "nodes.json"
    edges_path = OUTPUT_DIR / "edges.json"

    class NumpyEncoder(json.JSONEncoder):
        def default(self, obj):
            import numpy as np
            if isinstance(obj, (np.integer,)): return int(obj)
            if isinstance(obj, (np.floating,)): return float(obj)
            if isinstance(obj, np.ndarray): return obj.tolist()
            return super().default(obj)

    nodes_path.write_text(json.dumps(nodes_data, indent=2, ensure_ascii=False, cls=NumpyEncoder), encoding="utf-8")
    edges_path.write_text(json.dumps(edges_data, indent=2, ensure_ascii=False, cls=NumpyEncoder), encoding="utf-8")

    print(f"✓ Exported: {nodes_path}")
    print(f"✓ Exported: {edges_path}")
    print(f"  → {len(nodes)} nodes, {len(hubs)} hubs")
    print(f"  → {len(edges['centralized'])} centralized edges")
    print(f"  → {len(edges['decentralized'])} decentralized edges")
    print(f"  → {len(edges['distributed'])} distributed edges")


# ─── MAIN ─────────────────────────────────────────────────────────────────────
def main():
    print("\n🧠 Topologies of Thoughts — Graph Generator\n" + "─" * 45)

    notes = load_notes(NOTES_FILE)
    embeddings = embed_notes(notes)
    coords_3d = reduce_to_3d(embeddings)
    sim_matrix = cosine_similarity_matrix(embeddings)

    # Topology positions
    cluster_labels_list, decentralized_pos, hub_positions = build_decentralized(notes, embeddings)
    distributed_pos = build_distributed(coords_3d)

    # Gemini insights (cluster labels + center note)
    gemini_data = get_gemini_insights(notes, cluster_labels_list)
    center_idx = gemini_data["center_index"]

    centralized_pos = build_centralized(notes, embeddings, sim_matrix, center_idx)

    # Build edges
    edges = build_edges(sim_matrix, cluster_labels_list, len(notes))

    # Export
    export_json(
        notes, embeddings, sim_matrix,
        centralized_pos, decentralized_pos, distributed_pos,
        cluster_labels_list, hub_positions,
        edges, gemini_data
    )

    print("\n✅ Done! Data ready for the 3D viewer.\n")


if __name__ == "__main__":
    main()
