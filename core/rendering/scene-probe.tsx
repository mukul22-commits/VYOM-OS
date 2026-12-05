/* Diagnostic probe — mounted only with ?bare=1&probe=1. After the scene
   settles, reports renderer stats and every mesh's projected screen position
   to /api/diag so rendering issues can be debugged from server logs. */

import { useThree } from "@react-three/fiber";
import { useEffect } from "react";
import * as THREE from "three";

export function SceneProbe() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);

  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        const v = new THREE.Vector3();
        const meshes: { name: string; pos: string; vis: boolean; mat: string }[] = [];
        let groups = 0;
        scene.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const m = obj as THREE.Mesh;
            m.getWorldPosition(v);
            v.project(camera);
            const mat = Array.isArray(m.material) ? "multi" : (m.material as THREE.Material)?.type ?? "?";
            meshes.push({
              name: m.name || m.parent?.name || "(anon)",
              pos: `${v.x.toFixed(2)},${v.y.toFixed(2)}`,
              vis: m.visible,
              mat,
            });
          } else if ((obj as THREE.Group).isGroup) groups++;
        });
        const payload = {
          gpu: (() => {
            try {
              const glCtx = gl.getContext() as WebGL2RenderingContext;
              const ext = glCtx.getExtension("WEBGL_debug_renderer_info");
              return ext
                ? String(glCtx.getParameter(ext.UNMASKED_RENDERER_WEBGL)).slice(0, 120)
                : "masked";
            } catch {
              return "unknown";
            }
          })(),
          pixelRatio: gl.getPixelRatio(),
          size: `${gl.domElement.width}x${gl.domElement.height}`,
          drawCalls: gl.info.render.calls,
          triangles: gl.info.render.triangles,
          groups,
          meshCount: meshes.length,
          materials: [...new Set(meshes.map((m) => m.mat))],
          onScreen: meshes.filter((m) => m.vis).slice(0, 40),
        };
        void fetch("/api/diag", { method: "POST", body: JSON.stringify(payload) });
      } catch (err) {
        void fetch("/api/diag", { method: "POST", body: `probe threw: ${String(err)}` });
      }
    }, 7000);
    return () => clearTimeout(timer);
  }, [gl, scene, camera]);

  return null;
}
