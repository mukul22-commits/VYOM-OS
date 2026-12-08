/* Custom 3D optical crystal glass material — Section 2.3.
   MeshPhysicalMaterial with hardware transmission, calibrated IOR, thickness,
   attenuation tint, iridescence, clearcoat specular, and fresnel accent rim
   highlights (with single-pass translucent PBR fallback on software GPUs). */

import { forwardRef } from "react";
import * as THREE from "three";
import { useSessionStore } from "@/stores/session";

interface GlassMaterialProps {
  accent: string;
  roughness?: number;
  toneMapped?: boolean;
}

export const GlassMaterial = forwardRef<THREE.MeshPhysicalMaterial, GlassMaterialProps>(
  function GlassMaterial({ accent, roughness = 0.06, toneMapped = true }, ref) {
    const softwareGpu = useSessionStore((s) => s.softwareGpu);
    const effectiveQuality = useSessionStore((s) => s.effectiveQuality);
    const highFx = !softwareGpu && effectiveQuality !== "low";

    return (
      <meshPhysicalMaterial
        ref={ref}
        color={highFx ? "#d8e8ff" : "#0e224d"}
        transparent={!highFx}
        opacity={highFx ? 1 : 0.28}
        transmission={highFx ? 0.86 : 0}
        thickness={highFx ? 0.45 : 0}
        ior={1.52}
        attenuationColor={accent}
        attenuationDistance={2.2}
        roughness={roughness}
        metalness={highFx ? 0.03 : 0.08}
        clearcoat={highFx ? 1 : 0.65}
        clearcoatRoughness={highFx ? 0.05 : 0.12}
        reflectivity={0.96}
        iridescence={highFx ? 0.38 : 0.12}
        iridescenceIOR={1.32}
        specularIntensity={highFx ? 1 : 0.72}
        specularColor="#ffffff"
        envMapIntensity={highFx ? 1.85 : 1.15}
        depthWrite={false}
        toneMapped={toneMapped}
        onBeforeCompile={(shader) => {
          shader.uniforms.uFresnelColor = { value: new THREE.Color(accent) };
          shader.uniforms.uFresnelPower = { value: 2.3 };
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
               gl_FragColor.a = clamp(gl_FragColor.a + fres * 0.56, 0.16, 0.92);`
            );
        }}
      />
    );
  }
);
