/* FX pipeline — Section 2.8. Selective bloom (emissive only), vignette,
   and subtle film grain. Skipped when the renderer can't support it. */

import { EffectComposer, Bloom, Vignette, Noise } from "@react-three/postprocessing";
import { BlendFunction } from "postprocessing";

export function Fx() {
  return (
    <EffectComposer multisampling={0}>
      <Bloom
        mipmapBlur
        intensity={0.85}
        luminanceThreshold={0.85}
        luminanceSmoothing={0.25}
        radius={0.72}
      />
      <Noise opacity={0.018} blendFunction={BlendFunction.SCREEN} />
      <Vignette eskil={false} offset={0.22} darkness={0.62} />
    </EffectComposer>
  );
}
