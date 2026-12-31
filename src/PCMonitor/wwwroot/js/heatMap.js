import * as THREE from "/vendor/three-r188/three.module.js";

// Heat colours, from cold to the warning limit of the component.
const heatStops = ["#2f7fe0", "#1fae9a", "#f0b429", "#ff4438"].map((color) => new THREE.Color(color));
const coolTemperature = 25;
const maximumProbes = 16;

export const hasReading = (temperature) => temperature !== null && temperature !== undefined;

function heatRatio(temperature, limit) {
  return Math.min(1, Math.max(0, (temperature - coolTemperature) / ((limit ?? 90) - coolTemperature)));
}

export function heatColor(temperature, limit) {
  if (!hasReading(temperature)) return null;
  const position = heatRatio(temperature, limit) * (heatStops.length - 1);
  const index = Math.min(heatStops.length - 2, Math.floor(position));
  return heatStops[index].clone().lerp(heatStops[index + 1], position - index);
}

// Spreads the readings of several sensors over one component. Each sensor colours the area around
// it, and in between the temperature is blended, not the colour, so the scale stays true.
export function createHeatMap() {
  const uniforms = {
    heatCount: { value: 0 },
    heatProbes: { value: Array.from({ length: maximumProbes }, () => new THREE.Vector4()) },
    heatStops: { value: heatStops }
  };

  // Without readings the material keeps its normal colour.
  function setReadings(readings, limit) {
    const known = readings.filter(({ temperature }) => hasReading(temperature)).slice(0, maximumProbes);
    known.forEach(({ position, temperature }, index) => uniforms.heatProbes.value[index].set(...position, heatRatio(temperature, limit)));
    uniforms.heatCount.value = known.length;
  }

  function apply(material, heatLevel) {
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms, { heatLevel: { value: heatLevel } });
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 heatPosition;")
        .replace("#include <project_vertex>", "#include <project_vertex>\nheatPosition = (modelMatrix * vec4(transformed, 1.0)).xyz;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>
          varying vec3 heatPosition;
          uniform int heatCount;
          uniform vec4 heatProbes[${maximumProbes}];
          uniform vec3 heatStops[${heatStops.length}];
          uniform float heatLevel;
          vec3 readHeat() {
            float total = 0.0;
            float ratio = 0.0;
            for (int index = 0; index < ${maximumProbes}; index++) {
              if (index >= heatCount) break;
              vec3 offset = heatPosition - heatProbes[index].xyz;
              float weight = 1.0 / pow(dot(offset, offset) + 0.03, 1.25);
              total += weight;
              ratio += weight * heatProbes[index].w;
            }
            float place = ratio / total * ${(heatStops.length - 1).toFixed(1)};
            vec3 color = heatStops[0];
            for (int index = 1; index < ${heatStops.length}; index++) color = mix(color, heatStops[index], clamp(place - float(index - 1), 0.0, 1.0));
            return color;
          }`)
        .replace("#include <color_fragment>", `#include <color_fragment>
          vec3 heat = heatCount > 0 ? readHeat() : vec3(1.0);
          if (heatCount > 0) {
            diffuseColor.rgb = heat * heatLevel;
            #ifdef USE_MAP
              diffuseColor.rgb *= 0.8 + 6.0 * sampledDiffuseColor.g;
            #endif
          }`)
        .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance *= heat;");
    };
  }

  return { setReadings, apply, isActive: () => uniforms.heatCount.value > 0 };
}
