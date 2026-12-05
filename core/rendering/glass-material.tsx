/* Custom crystal glass material — Section 2.3.
   MeshPhysicalMaterial with hardware transmission + software WebGL
   translucent glass fallback, iridescence, clearcoat specular, and fresnel
   accent rim highlights. */

import { forwardRef } from "react";
import * as THREE from "three";
import { useSessionStore } from "@/stores/session";

interface GlassMaterialProps {
  accent: string;
  roughness?: number;
  toneMapped?: boolean;
}

export const GlassMaterial = forwardRef<THREE.MeshPhysicalMaterial, GlassMaterialProps>(
  function GlassMaterial({ accent, roughness = 0.08, toneMapped = true }, ref) {
    const softwareGpu = useSessionStore((s) => s.softwareGpu);
    const effectiveQuality = useSessionStore((s) => s.effectiveQuality);
    const highFx = !softwareGpu && effectiveQuality !== "low";

    return (
      <meshPhysicalMaterial
        ref={ref}
        color="#0b1b3f"
        transparent
        opacity={highFx ? 0.2 : 0.24}
        roughness={roughness}
        metalness={0.06}
        clearcoat={highFx ? 1 : 0}
        clearcoatRoughness={0.08}
        reflectivity={0.95}
        iridescence={highFx ? 0.28 : 0}
        iridescenceIOR={1.3}
        specularIntensity={highFx ? 1 : 0.4}
        specularColor="#ffffff"
        envMapIntensity={highFx ? 1.65 : 0.75}
        depthWrite={false}
        toneMapped={toneMapped}
        onBeforeCompile={(shader) => {
          shader.uniforms.uFresnelColor = { value: new THREE.Color(accent) };
          shader.uniforms.uFresnelPower = { value: 2.4 };
          shader.fragmentShader = shader.fragmentShader
            .replace(
              "#include <common>",
              `#include <common>
               uniform vec3 uFresnelColor;
               uniform float uFresnelPower;`
            )
            .replace(
              "#include <dithering_fragment>",
              `#include <dithering_fragment>
               float viewDot = abs(dot(normalize(vNormal), normalize(-vViewPosition)));
               float fres = pow(1.0 - clamp(viewDot, 0.0, 1.0), uFresnelPower);
               gl_FragColor.rgb += fres * uFresnelColor * 0.95;
               gl_FragColor.a = clamp(gl_FragColor.a + fres * 0.54, 0.14, 0.86);`
            );
        }}
      />
    );
  }
);
