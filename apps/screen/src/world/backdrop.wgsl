struct StageU {
  time: f32,
  aspect: f32,
  speed: f32,
  glow: f32,
  pulse: f32,
  beatPulse: f32,
  phase: f32,
  _pad: f32,
}

@group(0) @binding(0) var<uniform> u: StageU;

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let p = (in.uv - vec2f(0.5, 0.45)) * vec2f(u.aspect, 1.0);
  let d = length(p);
  let t = u.time * u.speed;

  let base = mix(vec3f(0.018, 0.032, 0.055), vec3f(0.008, 0.013, 0.024), smoothstep(0.0, 1.05, d));
  let palette = select(
    select(vec3f(0.14, 0.52, 0.85), vec3f(0.18, 0.72, 0.68), u.phase > 1.5),
    vec3f(0.88, 0.62, 0.22),
    u.phase > 2.5
  );
  let drift = 0.5 + 0.5 * sin(t * 1.4 + p.x * 2.1 - p.y * 1.7);
  let halo = exp(-d * d * 4.2) * (0.28 + 0.22 * drift) * u.glow;
  let ringPos = 0.28 + 0.06 * sin(t) + 0.16 * u.beatPulse;
  let ring = exp(-pow((d - ringPos) * 14.0, 2.0)) * (u.pulse * 0.22 + u.beatPulse * 0.9);
  return vec4f(base + palette * (halo + ring), 1.0);
}
