# Lighting & shadows

Rules from GPU Gems; tags → [index.md](index.md). "Modern:" bullets are later additions, not from the book.

## Cinematic "uberlight" light controls [GG1-10]
- Treat lights as art-directable, not physical: per-light, per-object selection (light linking), separate ambient/diffuse/specular weights, per-object overridable. A few lights then light a whole set.
- Shape the light: near/far distance truncation with smooth falloff zones; "barn door" = truncated pyramid with superellipse cross-section (circle..square), soft edges, shear for window/door effects. Evaluate in light space: `p = P.xy/P.z; a=width,A=width+edge`.
- Shadow control: shadow colour/density instead of black (direct-only lighting makes shadows too dark). Tint shadows (e.g. slightly blue outdoors). `diffuseCol = lerp(ShadowColor, LightColor, shadow)`.
- Fill shadows via the diffuse term (keeps gradients), not a flat ambient; kill specular inside shadow (`spec *= shadow`) since the fill fakes interreflection.
- Cookies: projective texture modulating light colour (`lerp(color, cookie, density)`) for gobos, window light, off-screen casters; soft cookies add visual detail cheaply.
- Allow artist-chosen casters/receivers and shadow offset/softness cheats; the pass/fail decision is secondary, how its result is used is the point.
- Perf: shaping math is the costly part; bake the superellipse/falloff into a lookup texture indexed by projected light-space coordinates.
- Modern: same ideas as light functions / IES profiles / light channels / cookie textures in clustered or deferred renderers.

## Shadow map antialiasing: PCF [GG1-11]
- Shadow maps can't be prefiltered: compare first, then average (percentage-closer filtering). Never blur depth then compare.
- Fixed 4x4-texel kernel (offsets -1.5,-0.5,0.5,1.5, unaligned to texel grid) works under any magnification: adjacent pixels' kernels overlap heavily so edges stay smooth with no stochastic sampling.
- Hardware depth-compare sampler already does 2x2 bilinear PCF per tap (8-bit result, no banding); 16 taps ~ 4 such fetches.
- Cheaper: 4 of 16 taps per pixel chosen by screen-space dither (`frac(pos.xy*0.5)>0.25`), like ordered dithering; trades smooth edges for fine noise.
- `offset_lookup(map, loc, off) = tex2Dproj(map, float4(loc.xy + off*texelSize*loc.w, loc.z, loc.w))`.
- Limit: constant-size kernel gives uniform softness, not contact-hardening; higher res/PSM don't help when the light is near-parallel to the surface (magnification -> infinity).
- Modern: `SampleCmp` with a Poisson/vogel disk rotated per pixel + TAA; PCSS for variable penumbra.

## Omnidirectional (point light) shadow maps [GG1-12]
- Render 6 cube faces at 90 deg FOV from the light; store squared distance (`dot(L,L)`, no sqrt) and compare squared distance in the lookup with `texCUBE(map, -L)`. Distance-based, so no per-face projection math needed.
- Bias: multiplicative (`distSq*bias`) works best in practice; additive on squared distance is nonlinear, no bias gives acne.
- Memory: 6 faces + depth at 1024^2 RGBA8 = 28 MB; reuse one cube map across lights (one light per pass).
- Pass layout: depth-only prepass, then per light: render shadow cube, then additive lighting pass on visible pixels only.
- Normalise scene to a small range (-0.5..0.5) to keep 16-bit/packed precision sane.
- Soft edges: jitter the lookup direction (`-L + filter[i]`, 4 taps), compare each, average (PCF). Not true penumbra: ignores occluder/receiver distance.
- (legacy: packing depth into RGBA8 as `frac`/`floor` bytes; float cube formats are now standard.) Modern: R32F/D32 cube or cube-array depth, single-pass layered rendering with geometry/instancing.

## Soft shadows via occlusion interval maps [GG1-13]
- Precomputed visibility for a single light on a fixed path (sun): per texel store rise/fall times of visibility (run-length encoded over light parameter t). 256 rays along the path give 8-bit edges.
- Soft shadow = visibility averaged over a time window dt (linear light): `vis = saturate(min(fall, tEnd) - max(rise, tStart)) / dt`, 4 intervals per RGBA texture pair, summed via `dot(1/dt, ...)`. ~6 instructions.
- Penumbra width = window dt; change it at runtime for softer or harder light.
- Needs unique (non-overlapping) UVs; half-res maps are fine since soft shadows hide it. No compression, no filtering (point sample) because edge values are discontinuous.
- Limits: static geometry, one light trajectory; penumbra is anisotropic (soft along path, hard across).
- Modern: baked sun-path shadow data for static scenes; for dynamic use PCSS/ray-traced shadows.

## Perspective shadow maps (PSM) done right [GG1-14]
- Aliasing source: shadow texels near camera are huge in screen space. PSM builds the map in post-projective space so near geometry gets more texels. Original issues: "virtual camera" slideback hurts quality, quality depends on light/camera angle, constant bias breaks.
- Fix 1: inverse projection (near plane negative, far positive) lets the light "see past infinity" for lights behind the camera; no virtual camera needed. Needs ~24-bit depth.
- Maximise camera near plane: `z_ndc` precision is dominated by Zn (Zn=1 m puts first metre in half the unit cube). Estimate Zn from bounding volumes/collision, not depth readback (stalls).
- Light camera fit: only focus on shadow receivers (not whole cube); aim at the minimal cone around receiver points in post-projective space (linear time). Quality drops when light faces the camera.
- Alt: cube-map shadows on the unit cube faces (3-5 used) so quality is independent of light angle; also handles point lights.
- Bias: compute in world space and transform: `P' = (P + L*(a + b*Ltexel)) * M`, Ltexel = world-space texel size; use slope-scaled bias when depth textures allow. Constant bias fails.
- Blur trick: write colour channel in shadow pass (1 for ground, 0 for casters), Gaussian-blur it, sample as projective texture on ground/walls (no self-shadowing needed); channels carry separate receivers.
- Modern: cascaded shadow maps (stable, texel-snapped), sampler-compare PCF, SDSM fitting; PSM largely replaced by CSM.

## Visibility management for per-pixel lighting [GG1-15]
- Multipass lighting multiplies batches: ambient pass + (shadow + light) x lights x objects (14 -> 98 batches for 3 lights). Cut passes first, then prune with visibility.
- Sets: V (camera-visible), L (light-visible), I = V∩L (objects to light), S (shadow casters into view). Don't reuse I as S: off-screen casters cast into view.
- Light inside frustum: S = F∩L (F = all in-frustum objects, not occlusion-culled V, since hidden objects still cast). Light outside: casters must overlap the convex hull of frustum + light point (planes facing light + silhouette-edge planes through the light).
- Use separate batch lists for shadow and lighting passes (materials irrelevant to shadows, merge them).
- Point lights break projection-based culling; use cube-face queries or a projection-free visibility system.
- Tight scissor rect: union of projected bounds of objects in I, intersected with light bound rect; avoids huge scissors for large-radius lights in corridors.
- Measured: frustum-only 0.56 -> full pipeline 1.00 normalized fps, batches 1414 -> 437.
- Modern: tiled/clustered light culling, depth-bounds, GPU-driven culling; same principle (only touch pixels/objects a light affects).

## Shadow volumes [GG1-9]
- Stencil shadow volumes give hard, pixel-exact shadows from point/spot/directional lights, for any geometry in the depth buffer; need closed (crack-free, 2-manifold) casters, assert 2 faces per edge. Bad for alpha-tested, billboard or deforming casters.
- Passes: ambient/emissive pass writes depth; per light clear stencil, mark shadow volume, add light where stencil==0 with additive blend (`ONE,ONE`), `DepthMask(0)`, `LEQUAL`/`EQUAL` to avoid z-fight.
- Volume = light cap (light-facing tris) + dark cap (back tris at infinity) + sides (silhouette edges extruded). Double vertex buffer (w=1 and w=0), vertex shader extrudes `w=0` copies away from the light; infinite far-plane projection matrix.
- Z-fail (count when depth fails: back incr, front decr, wrapping ops, two-sided stencil) is robust; z-pass needs no caps but fails if the camera is inside a volume. Per-caster choice: use z-pass "uncapped" when the viewport is conservatively outside its volume.
- Directional lights: no dark cap, sides are triangles to one point (-L).
- Culling: skip casters/receivers outside light range; cull caps and sides separately vs frustum (casters outside frustum can still cast in).
- Fill rate is the bottleneck: finite volumes (extrude only to light radius), scissor to projected light bounds, depth-bounds test on [zMin,zMax]; together ~4x faster.
- Silhouette on CPU blocks GPU skinning (shader-based silhouette extrusion is a research alternative). Modern: shadow maps dominate; volumes remain for pixel-exact hard shadows.

## Real-time irradiance environment maps (SH) [GG2-10]
- Diffuse irradiance map = cosine-lobe convolution of the environment, indexed by normal; one lookup replaces summing many lights. Specular (Phong) variant indexed by reflection vector with `pow(max(0,R.L), s)`.
- Brute force is O(MN); use spherical harmonics: order-2 (9 coeffs/channel, (l+1)^2) captures diffuse to ~1% error; convolution = per-band multiply by constant coefficients A_l.
- GPU: pass 1 projects env map into SH (per coefficient: sum of radiance * dω*Y_lm; precompute weight tables per texel, tile them, `VPOS` selects tile); pass 2 multiplies by A_l and evaluates Y_lm per output texel.
- Runs at 300+ fps on 2004 GPU for dynamic scenes (flares, moving sun).
- Limit: no shadowing in irradiance; pair with ambient occlusion/bent normals.
- Modern: compute-shader SH projection/ GGX prefiltered cubemap mip chain, SH L2 probes (4x4 matrix or 9-coeff evaluate per vertex/pixel).

## Approximate BTF materials from few images [GG2-11]
- Capture ~10 photos of a flat isotropic material with a distant light moving on an arc (10 deg steps, fixed camera) to get self-shadowing/mesostructure.
- Build a "shading map": volume texture where slice index = target average radiance; resample slices so average radiance is linear.
- Render: evaluate any BRDF*cos -> r; lookup `tex3D(map, s, t, r/aMax)` with trilinear filtering, multiply by light intensity. Artist still owns the BRDF, texture supplies fine detail.
- Use per-pixel dependent lookup (not per-vertex) to avoid undersampling; clamp or scale if r > aMax.
- Works for small-scale, isotropic cloth/suede/leather; fails for strong specular, large features, anisotropy.
- Modern: normal+AO+cavity maps, sheen BRDFs; same "luminance indexes into a detail ramp" idea resembles toon/ramp shading.

## Tile-based (Wang) texture mapping [GG2-12]
- Build huge non-repeating textures from a small tile set: Wang tiles (edge colours must match), index texture says which tile per cell; frac of scaled UV selects texel in the packed tile atlas.
- Pack tiles without padding so hardware bilinear works: shared-edge tiles are adjacent via the 1D index formula (`TileIndex1D(e1,e2)`), horizontal from left/right edges, vertical from top/bottom.
- Pass explicit `ddx/ddy` of the unwrapped UV to tex2D, otherwise LOD jumps at tile seams.
- Mip pitfall: auto-mipmaps of packed tiles are not valid Wang tiles; average edges of same colour ID at coarse levels. Coarse mips of the virtual texture are approximate.
- Cost: 2 fetches; 25-50% slower than one big texture, large memory savings.
- Modern: virtual texturing, texture bombing/stochastic tiling, `SampleGrad` with explicit derivatives.

## Running offline shader graphs on the GPU (mental ray Phenomena) [GG2-13]
- Combine shader graphs into one fragment program at runtime (Cg interfaces: every parameter type has an `eval(params)` interface; a constant is a struct implementing it).
- One shared pass-through vertex shader sends eye-space position, normal, UV derivatives, 4 UV sets, face sign; fragment `main()` evaluates the root shader (also handles depth-peel discard for OIT).
- Fallback: if the GPU build fails (memory, compile limit), render that object in software.
- Result: ~10x or more faster than CPU with matching output; shader compile time is the main cost.
- Transferable: node-graph materials compile to one uber shader; keep a CPU/reference path for validation. Modern: TSL/MaterialX/Slang, specialisation constants.

## Dynamic ambient occlusion and indirect light [GG2-14]
- Treat each vertex as an oriented disk element (position, normal, area = sum of 1/3 of adjacent triangle areas); no visibility tests, just approximate shadowing between elements.
- Element-to-element occlusion: `(1 - rsqrt(A/d2 + 1)) * saturate(dot(En,v)) * saturate(4*dot(Rn,v))` (A pre-divided by PI). Accessibility = 1 - sum; bent normal = receiver normal - sum(value * v).
- Multipass: pass 2 weights each emitter by its previous accessibility to remove double shadowing; use a weighted average of pass 1 and 2 (extra passes: diminishing returns).
- Hierarchy: merge neighbouring elements into parent disks (average position/normal, sum area), traverse per receiver with level descent when near; reduces O(N^2).
- Indirect bounce: replace solid angle with disk-to-disk form factor `A*sat(En.v)*sat(Rn.v)/(d2+A)`, one transfer pass + two shadow passes; area lights are emitters with initial radiance.
- Perf: ~150M element pairs/s on 2004 GPU; works on animated geometry.
- Modern: screen-space AO (GTAO), SDF/ray-traced AO, voxel/probe GI; this per-vertex form suits compute shaders for skinned characters.

## Blueprint & sketchy NPR via depth peeling + edge maps [GG2-15]
- Image-space edges: render normal buffer + linear z to textures, run a Sobel/neighbour-difference on both; z discontinuity gives silhouettes, normal discontinuity gives creases.
- Hidden edges: depth-peel layers (pass i keeps fragments with z > depthLayer[i-1], then normal depth test), build an edge map per layer, blend layers back-to-front with edge intensity as alpha. Only the first few layers matter.
- Stop peeling when an occlusion query shows fewer than a set fraction of fragments pass. Depth masking: stop once a chosen fraction of a target component is visible.
- Depth sprites: draw a screen quad that writes z from a texture (discard z==1) so image-space results depth-sort against normal geometry.
- Sketchy look: offset the edge/shade-map lookup by a correlated Perlin-noise texture times a user 2x2 "uncertainty" matrix. Noise gives frame coherence; white noise would shimmer.
- Modern: depth-peeling is replaced by weighted-blended OIT or per-pixel linked lists; edge detection is a cheap post-process on depth+normals.

## Analytic atmospheric scattering (Nishita/O'Neil) [GG2-16]
- Integrate in-scattering along the camera ray with ~5 samples (trapezoid). Each sample needs an optical-depth integral toward the sun and one toward the camera. Brute force is 5x(5+5) integrals per vertex, so avoid it.
- Optical depth depends only on altitude h and sun angle. With scale height H0=0.25 it fits `scale(cosθ) * exp(-4h)`, and `scale(x)=0.25*exp(-0.00287 + x*(0.459 + x*(3.83 + x*(-6.80 + x*5.25))))`. This replaces the lookup table with a few ALU ops. (Constants are tied to H0 and the atmosphere/planet radius ratio. Refit if you change them.)
- Rayleigh `K ~ 1/λ^4` (use 0.650, 0.570, 0.475 µm), phase g=0. Mie g about -0.99 to -0.75 (tight sun halo). Do the phase function per-pixel, because per-vertex phase shows tessellation artifacts. The Rayleigh phase is often dropped because it looks too bright at 0/180 degrees.
- Take the first sample at the atmosphere boundary with a start offset, since density there is not exactly zero. Use separate "from space" and "from atmosphere" shader variants, not branches.
- Output HDR and tone-map with `1 - exp(-exposure * c)`. Without HDR the sky clips or goes dark.
- Pitfall: rays from a sample through the camera can pass through the planet and give huge negative heights. Clamp or branch.
- Modern: precompute transmittance, multiscatter and sky-view LUTs (Bruneton, Hillaire) and evaluate per pixel. Space-view blending needs no special case.

## Soft-edged shadows: jittered PCF with early-out [GG2-17]
- PCF is the cheap soft-shadow approximation: sample one shadow map N times with offsets and average the comparison results, never the depths. Blurring depth is wrong.
- Fixed offset grids band unless the penumbra is tiny. Use stratified/jittered disk samples: `r = sqrt(v)`, `θ = 2πu` maps a jittered square to an equal-area disk. Use up to ~64 samples for wide penumbrae.
- Precompute jitter in a tiled 3D texture (s,t = screen tile, r = sample index), two offsets packed per RGBA texel, normalised to [-1,1]. Scale by a blurriness factor. Tile frequency must be high so repeats read as noise.
- Cost control: take 4-ish estimation samples jittered near the disk edge first. If all agree (all lit or all shadowed), stop. Otherwise run the full loop. Pixels in a penumbra cluster, so dynamic branching stays coherent.
- Per-pixel branching only pays if neighbouring pixels branch the same way. Bad coherence loses the gain.
- Use hardware depth-compare texture formats rather than fp shadow maps with manual compares.
- Modern: Poisson/Vogel disk + per-pixel rotation, PCSS (blocker search sets the radius), or temporal accumulation.

## Vertex texture displacement water [GG2-18]
- Sum several tiled, time-scrolled height maps (octaves, artist-paintable) for displacement. Light with a normal-map sum computed per pixel.
- Camera-centred radial grid mesh gives free distance-based LOD. Skip ROAM/SOAR-style complexity.
- Vertex-texture filtering was missing (legacy). Pack the 4 neighbouring heights per texel so one fetch equals bilinear. For trilinear, use camera distance as LOD and fetch two mips only where both matter.
- Cull in the vertex shader: if the clip-space vertex is outside the frustum, skip the expensive fetches (per-vertex only, so partially visible triangles can distort).
- Fix the flat-water lighting assumption (back faces of waves look bright) by tilting the normal toward the viewer.
- Local choppiness (ship wakes, splashes) is added as extra height-map layers drawn at the object position.
- Modern: FFT ocean (Tessendorf) in compute, plus tessellation/mesh LOD. Vertex texture fetch is now cheap.

## Generic refraction via back-buffer distortion [GG2-19]
- Render the scene without refractive meshes into texture S. Draw refractive meshes sampling S at `uv + normalMap.xy * strength`. No second geometry pass and no clip plane.
- Leakage: perturbed lookups pull in occluders that sit in front of the refractive mesh. Fix with a mask in S.alpha (clear to white, refractive meshes write black). If the offset sample hits mask=white, fall back to the unperturbed uv.
- Water: 4 bump layers at increasing UV scales, blended with a planar reflection map by Fresnel. Glass: env-bump reflection blended with S by per-pixel Fresnel. Chromatic aberration is a separate offset per channel.
- Limitation: overlapping refractive surfaces of different colours composite wrongly (single-layer approximation).
- Modern: the same distortion is a "transmission" pass using a copied/mipped opaque colour buffer. Roughness picks the blur mip.

## Deferred shading, S.T.A.L.K.E.R. postmortem [GG2-9]
- Cost is bounded by G-buffer creation + lighting + post. Lights are the unbounded term, so optimise lighting first: cull lights hierarchically with occlusion queries, shade only the lit pixels, and merge/simplify lights (many were GI-fakes, diffuse-only, unshadowed).
- G-buffer: pick the format first. Reconstruct position from depth (z/w, or linear distance + view ray). Store normals in eye space. A fat format (>32 bpp) multiplies the cost of every light's reads. Their layout was 32 bpp position-ish, normal+misc, and material/AO/gloss as 8-bit each.
- Mask pixels with stencil (sky, AO==0, light volume) so light passes touch only affected pixels.
- Point-light shadows: treat as six spotlight shadow maps (one render target switch, free per-face sizing, hardware PCF, packable). Dual-paraboloid breaks under per-pixel nonlinear projection.
- Sun: a single 2048^2 shadow map with a perspective warp. Static-caster visibility can be precomputed per light.
- Several material types in one pass via a material-index channel plus a LUT, not per-object shader swaps.
- Modern: tiled/clustered shading with compute; octahedral normal encoding; reverse-Z depth.

## Parallel-split shadow maps (cascades) [GG3-10]
- Split the view frustum with planes parallel to the view plane and give each split its own shadow map. This cuts perspective aliasing (dz/(z ds)), which grows hyperbolically near the camera in a single map.
- Practical split: `C_i = λ·n(f/n)^(i/m) + (1-λ)·(n + (i/m)(f-n))`, with λ around 0.5 (pure log is ideal but wastes near splits, pure uniform equals one SM). First tighten near/far to visible objects.
- Per split: take the AABB of the split frustum in light clip space and build an off-center orthographic "crop matrix" (`scale = 2/(max-min)`, `offset = -0.5(max+min)*scale`). Final matrix = lightView * lightProj * crop. Scene-dependent variant also moves the light near plane back to cover all casters.
- Select the split in the pixel shader by comparing view-space z (or distance) with the split ends. Use border-colour addressing for out-of-range lookups. Texture arrays remove the sampler limit.
- Render each caster once into every split it touches with a geometry shader or instancing and a render-target-array slice (firstSplit/lastSplit per caster). This replaces m shadow passes.
- Pitfall: projection aliasing (cosφ/cosθ at grazing angles) is not fixed by splitting. Also snap crops to texel size to stop swimming (modern practice).
- Modern: 3-4 cascades, stable fitting, blend bands between cascades, depth-array + SamplerComparisonState.

## Shadow volumes: robust and efficient [GG3-11]
- Z-pass counts front/back volume faces in the stencil buffer. It breaks when the camera is inside a volume. Z-fail (Carmack's reverse) counts behind the depth-fail point and is robust, but it needs both caps and costs more fill.
- Volume geometry: for each light-facing triangle draw the front cap, extrude the back cap to infinity (w=0), and extrude silhouette edges. Enable depth clamp so the far plane doesn't clip volumes at infinity.
- Use two-sided stencil (INCR_WRAP/DECR_WRAP) to do it in one pass. Wrap ops avoid overflow.
- Robustness for non-manifold or open meshes: extrude every edge without a neighbour, and consider all polygons (not only light-facing) for edges and caps, so each edge is extruded the right number of times.
- Perf: switch per volume between z-pass and z-fail by a conservative "camera inside volume" test. Skip volumes with hierarchical occlusion culling (async queries, temporal coherence). Scissor/depth-bounds-test to the light.
- Modern: shadow maps dominate. Volumes remain for hard-edged exact shadows on closed meshes.

## High-quality ambient occlusion (Bunnell disks, robust) [GG3-12]
- Approximate the mesh with per-vertex disks in a hierarchy (coarse parents of disk groups). Occlusion at a point traverses the tree and descends only when the disk is near (epsilon about 8). Cost is O(n log n) rather than O(n^2).
- Visibility: iterate the occlusion pass over disks 2+ times, with each pass using the previous occlusion as a visibility term. It does not always converge, so blend the last two iterations (e.g. average) and bias the result.
- Artifact 1 (disk-shaped discontinuities): switching a parent disk for its children changes the value. Fix: inside a transition zone also evaluate the parent and interpolate between the parent's and the children's sums.
- Artifact 2 (pinching near finest-level disks): evaluate the leaf level with exact point-to-triangle form factors (clip the triangle to the shading plane) instead of disks.
- Make it per-fragment (not per-vertex) to capture detail and avoid linear interpolation artifacts on sparse meshes. Disk shading is cheaper than fragments.
- It over-estimates occlusion (a closed room goes black). Attenuate each element's contribution by 1/d^2 and attenuate leaf triangles to taste.
- Modern: precompute offline, or use screen-space HBAO/GTAO and RT AO. The disk-hierarchy idea persists in dynamic-object AO.

## Volumetric light scattering (god rays) as a post-process [GG3-13]
- Screen-space radial gather: for each pixel, march `n` samples toward the light's screen position, step `delta = (uv - lightUV) / n * density`; accumulate `sample * weight * decay^i`, multiply the sum by `exposure`. `decay` in [0,1] fades shafts away from the light; `density` trades range for alias-free spacing.
- Sample an **occlusion buffer, not the shaded frame**: occluders drawn black and untextured (depth-pre-pass style), with only the sky/light bright; composite additively over the shaded scene. Gathering from textured geometry streaks; if you must, lower occluder contrast (fog, aerial perspective).
- Run it on a downsampled, bilinear-filtered source (cheaper, softer); jitter/stochastic start offsets hide banding at low sample counts. Multiple lights = one additive pass each.
- Pitfalls: shafts from background bleed over near foreground (reads as a lens effect); occluders leaving the screen make shafts flicker → render a guard band; light near/behind the view plane → clamp its screen position or fade the effect out by `dot(viewDir, lightDir)`.
- Semi-transparent occluders work for free, since it's image-based. Any bright image source works, not just the sun.
- Modern: froxel/volumetric fog with shadow-map in-scattering for correct depth ordering; keep the radial blur as a cheap stylised/mobile option.

## Summed-area variance shadow maps (VSM/SAVSM) [GG3-8]
- PCF problems: needs many samples, no hardware filter on depth compares, bias must match the whole filter region's depth range. VSM stores `(d, d²)` so it can be filtered linearly (mip, aniso, MSAA, separable blur).
- Lookup: `m=E[d], var=E[d²]-m²`, with `var=max(var, minVar)`. If `t<=m` the pixel is lit, else `p_max = var/(var+(t-m)²)` (one-tailed Chebyshev, an upper bound). Output for light scale is `p_max`.
- Bias: store `M2 = d² + 0.25(dx² + dy²)` using ddx/ddy of d (a locally planar texel). Clamp the derivative term, or skip it. A min-variance clamp (~1e-4) alone often suffices.
- Light bleeding (overlapping occluders): remap `p = linstep(amount, 1, p_max)` (or smoothstep). It's nearly free and artist-tunable. It darkens penumbrae slightly.
- Use a linear depth metric (distance to light, or light-plane z) with 32-bit float. Post-projection z loses precision with distance. Combine with cascades. It tolerates partitioning artifacts.
- SAT for per-pixel variable-width filters (soft shadows by blocker search): box average of any rectangle in 4 fetches. It burns log2(w*h) bits of precision (512^2 = 18 of 23 mantissa bits). Mitigate: bias values by -0.5, split moments across 4 channels, use 32-bit ints with wraparound, or doubles. Build by line-by-line or recursive doubling.
- Perf: blurred VSM is best for constant widths. SAVSM wins when widths vary per pixel (no branching).
- Modern: EVSM (exp warp, two exponents) cuts bleeding. PCSS/PCF with Poisson are alternatives. Compute-shader prefix sums build the SAT quickly.

## Interactive cinematic relighting with GI [GG3-9]
- When only lights change: cache position/normal/material of visible points in a deep frame buffer (G-buffer), so direct lighting is deferred shading over a fullscreen quad.
- Direct-to-indirect transfer: `indirect(view) = T · direct(gather)`. Gather samples (pos, normal, albedo; diffuse only, so no caustics) cover the whole scene, not just the visible part. Use a power-of-4 count (e.g. 65 536) mapped to a square texture so neighbouring texels are similar.
- Split `T = F·(M + I)`: final gather `F` (view←gather, high precision, analytic) and multibounce `M` (gather←gather, low precision via photon shooting from the gather samples), because `M` is blurred by `F`.
- Compress rows with 2D Haar wavelets: keep about 100 coefficients per row for `F` (about 40 for `M`), ranked by |coef| × basis support area, not raw magnitude. A dense 640×480×65 536 matrix is impossible.
- GPU sparse multiply as blending: pack coefficient blocks into 4096² atlases (8-bit, scale/offset per quad), draw one quad per block with additive blend, and cull quads in the vertex shader when `norm·lightCoef < eps` (+50% fps, no visible loss).
- Supersample direct lighting 2×2, compute indirect at 1×, upsample with nearest-by-normal/position in 3×3 to avoid leaking across edges.
- Modern: same structure as PRT/probe GI. Today use DDGI/irradiance probes or radiance caching, with RT for transfer.
