---
name: gpu-gems
description: Real-time rendering and GPU-compute techniques distilled from all 131 chapters of NVIDIA GPU Gems 1, 2 and 3, modernised. Use when designing or reviewing a rendering feature, pass layout or GPU algorithm in this repo — water/terrain/vegetation/crowds, instancing & culling, shadows (PCF, VSM, cascades, volumes), AO & GI, skin/SSS, IBL, deferred shading, bloom/DoF/motion blur/god rays, gamma, particles, fluids & physics, scan/sort/reduce, compute-shader patterns, profiling bottlenecks. Complements shader-craft (per-shader craft); this is technique and architecture.
---

# GPU Gems

Golden rules first. Each technique lives in `references/`; load only the file you need:

| Topic | File |
|---|---|
| Water, caustics, fire, grass, trees/wind, terrain clipmaps, marching cubes, instancing, crowds, morph targets, tessellation, displacement, metaballs, occlusion culling | [references/geometry-nature.md](references/geometry-nature.md) |
| Shadow maps (PCF, omni, PSM, cascades, VSM/SAT), shadow volumes, uberlight, SH irradiance, dynamic AO, atmospheric scattering, refraction, deferred (S.T.A.L.K.E.R.), god rays, relighting | [references/lighting-shadows.md](references/lighting-shadows.md) |
| SSS & skin, AO/bent normals, BRDFs, local IBL, importance sampling, texture bombing, bicubic/high-quality filtering, AA lines, hair, 3D LUTs, Perlin noise, relief/cone stepping, multi-bounce reflections, deferred (Tabula Rasa) | [references/materials-rendering.md](references/materials-rendering.md) |
| Bloom, colour controls, DoF (survey + practical), motion blur, linear/gamma, HDR/EXR, off-screen particles, impostors, normal-map baking, octree textures, conservative raster, vector art, radiosity/final gather, vision | [references/image-post.md](references/image-post.md) |
| Bottleneck hunting, occlusion queries, shader interfaces/permutations, porting offline shaders, baking, engine-side shader integration | [references/pipeline-perf.md](references/pipeline-perf.md) |
| GPU architecture & streaming model, mapping algorithms to GPUs, scatter/gather, flow control, shader optimisation, scan, compaction, RNG, AES, Gaussian weights | [references/gpgpu.md](references/gpgpu.md) |
| Map/reduce/sort/search, stable fluids 2D/3D, volume rendering, deformers, linear algebra, sorting networks, LBM, FFT, rigid bodies, N-body, broad phase, SDF generation | [references/simulation.md](references/simulation.md) |
| Every chapter: tag → title → online URL → file | [references/index.md](references/index.md) |

Tags `[GG<book>-<chapter>]` resolve via the index. "Modern:" bullets are later additions, not from the books.

## Golden rules

### Measure, then move work
1. **Find the bottleneck before optimising.** Vary one stage's load at a time: resolution → fill/fragment, shader length → ALU, texture size/LOD bias → bandwidth, vertex format → fetch. If nothing moves, you're CPU-bound. The bottleneck changes per pass, so measure per pass. [GG1-28][GG2-35]
2. **Compute at the lowest frequency that works:** constant → CPU/uniform → per-vertex → per-pixel → per-sample. Bake 1–3-variable functions into LUTs only when ALU-bound and the lookups are coherent. [GG1-28][GG1-33][GG2-35]
3. **Batch or die:** instancing with per-instance data in buffers, atlases or arrays, and shader branches instead of state splits. Animated crowds = baked bone-matrix textures + instancing. [GG2-3][GG3-2][GG1-28]
4. **Never read GPU results back in the same frame.** Occlusion queries and readbacks run a frame late. Visible objects become the occluders, and hidden ones are tested with their bounding box. Modern: GPU-driven culling and indirect draws. [GG1-29][GG2-6]
5. **Cull lights and shadows by the pixels they touch:** tight light volumes, scissor/depth bounds, stencil-masked sky. Shadow casters ≠ visible objects (off-screen casters still cast). [GG1-15][GG2-9][GG3-19]

### Colour & image
6. **Light, blend, filter and mip in linear space.** Use sRGB texture formats for colour data only (not normals, masks or heights), and encode once at output. Gamma errors look like hue shifts, dark falloff and yellow speculars. [GG3-24]
7. **HDR in float targets, tonemap once at the end** (`1-exp(-k·c)` is the books' choice). Bloom only emitters or a threshold, at low res, as several widening blurs. [GG1-21][GG1-26][GG2-16]
8. **Low-frequency effects run at low resolution:** glow, DoF blur, particles, volumetrics at ½–⅛ res, with depth-aware composition (max-depth downsample, edge-detect and re-render edges at full res). [GG3-23][GG3-28][GG3-30]
9. **Separable filters with bilinear tap pairs**, and repeat a cheap blur rather than widening one. Variable-width blur costs O(1) per pixel with summed-area tables. Bicubic = 2×2 bilinear fetches plus a weight LUT. [GG1-21][GG2-20][GG3-39]
10. **Depth + inverse view-projection reconstructs world position:** motion blur, fog, DoF, soft particles (`saturate(k·(sceneZ−z))`), god rays and refraction all reuse the depth buffer. [GG3-27][GG3-23][GG3-19]

### Shadows
11. **Filter comparison results, never depths** (PCF). For filterable shadows, store moments (VSM `(d, d²)`, Chebyshev bound, clamp min variance, `linstep` the light bleeding). [GG1-11][GG2-17][GG3-8]
12. **Cascades for large views:** split by the practical scheme `λ·log + (1−λ)·uniform` (λ≈0.5), use per-split crop matrices, snap to texels to stop swimming, and render each caster once per split it touches. [GG3-10][GG3-19]
13. **Bias in world units, slope-scaled**, never a constant post-projection bias. Use linear depth (distance to light) for omni and VSM maps. [GG1-12][GG1-14][GG3-8]
14. **Soft-shadow cost control:** take a few probe taps first and run the full kernel only in the penumbra. Jittered/Vogel taps, never a regular grid. [GG2-17]

### Materials & lighting
15. **Skin and translucency:** physically based specular (F0≈0.028) plus diffusion as a sum of Gaussians. Each blur builds on the previous one (`G(v2)=G(v1)*G(v2−v1)`), with a stretch map for UV distortion. Cheap fallback: wrap lighting and thickness from light-space depth. [GG3-14][GG1-16]
16. **Ambient from SH:** 9 coefficients per channel capture diffuse irradiance to ~1%. Pair it with AO or bent normals, because SH has no shadowing. [GG2-10][GG1-17][GG2-14]
17. **Glossy IBL = importance sampling plus mip-filtered taps** (`lod` from `1/(N·pdf)`). This is also how prefiltered radiance maps are generated. [GG3-20]
18. **Deferred shading: the G-buffer is the contract.** Keep it thin (normals in 2 channels, position from depth), hide its layout behind get/set functions, and keep separate diffuse and specular accumulation targets. Transparency goes forward. [GG2-9][GG3-19]
19. **Art-directable lights beat physical ones** for look: light linking, shadow colour and density, cookies/gobos, shaped falloff (uberlight). [GG1-10]
20. **Break tiling** with texture bombing, Wang tiles or stochastic tiling, passing explicit derivatives (`textureGrad`) so mips survive the indirection. [GG1-20][GG2-12]

### Geometry & nature
21. **Water = sum of waves (Gerstner) for geometry plus scrolling normal octaves for detail**, with Fresnel blending reflection and refraction. Fake refraction by offsetting a scene-colour copy, masked to reject foreground leaks. Modern: FFT ocean. [GG1-1][GG2-18][GG2-19]
22. **Vegetation and wind:** layered sines weighted by vertex colour/height (trunk sway → branch → leaf flutter), alpha-to-coverage for foliage, and billboards/impostors at distance. [GG1-7][GG3-4][GG3-6][GG3-16]
23. **Terrain LOD from nested camera-centred grids** (clipmaps, radial grids) beats CPU mesh refinement. Procedural terrain = 3D density + marching cubes, built in GPU passes. [GG2-2][GG3-1]

### GPU computing
24. **Arithmetic intensity or bust:** keep data resident on the GPU, iterate there, and access memory coherently. Transfers and pointer chasing kill speed-ups. [GG2-29][GG2-32]
25. **Prefer gather to scatter.** When you must scatter: atomics, or sort-then-gather for determinism. [GG2-32][GG2-36]
26. **Scan is the universal primitive** (Blelloch, with bank-conflict padding): compaction, radix sort, SATs, histograms, broad phase. Use a library scan when one exists. [GG3-39][GG3-32][GG2-36]
27. **Divergence costs both sides of a branch.** Split coherent regions statically (interior vs boundary kernels) and compact active elements instead of masking them. [GG2-34]
28. **Grid fluids:** semi-Lagrangian/MacCormack advection (clamped), Jacobi or multigrid pressure with at least 20 iterations, ping-pong buffers, vorticity confinement, fp16 storage with fp32 maths. [GG1-38][GG3-30]
29. **Physics on the GPU = particles + spatial grid:** rigid bodies as particle sets, a uniform grid with a radix sort for neighbours, and tiled N-body in shared memory. [GG3-29][GG3-31][GG3-32]
30. **Check float precision for indices and sums:** fp16 can't address past 2048, SATs burn log2(w·h) mantissa bits, and long sums need fp32. [GG2-32][GG3-8][GG3-39]

### Volumes & raymarching
31. **Volume rendering:** front-to-back compositing with early ray termination, half-voxel steps clipped by scene depth, and jittered starts or pre-integration against slice banding. [GG1-39][GG3-30]

## This repo (Three.js WebGPU + TSL)

- The books' render-to-texture "GPGPU" passes map to TSL `compute()` with storage buffers or textures: scatter and atomics are allowed, so prefer the modern bullet whenever a chapter works around a 2004 limitation.
- For shader-level details (tonemapping curves, noise, AA, NaN guards, TSL equivalents, render-target formats), follow `shader-craft`. This skill decides which technique and pass layout to use; `shader-craft` decides how to write the shader.
- Reuse before adding: a new technique helper (scan, SH projection, blur chain, cascades) goes into shared utils once, not inline per scene.

## Coverage notes
All 131 free online chapters (developer.nvidia.com/gpugems) were downloaded and distilled. The site renders equations as images, so some formulas are paraphrased from the surrounding text and the code listings were skimmed rather than transcribed. Check exact constants against the chapter URL in the index before relying on them.
