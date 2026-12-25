# Materials & high-quality rendering

Rules from GPU Gems; tags → [index.md](index.md). "Modern:" bullets are later additions, not from the book.

## Real-time subsurface scattering approximations [GG1-16]
- Cheapest SSS: wrap lighting `diff = max(0,(NdotL + wrap)/(1+wrap))`, wrap 0..1 (~0.2 skin); crude Oren-Nayar stand-in, lowers the ambient/fill needed.
- Bake wrap + red scatter band + spec power into a 2D LUT indexed by (NdotL, NdotH)*0.5+0.5: `scatter = smoothstep(0,w,x)*smoothstep(2w,w,x)` tinted ~(0.15,0,0), w~0.3 (shininess 40 in LUT alpha).
- Thickness via light-space depth map: `s = d_out - d_in`; transmittance `exp(-s*sigma_t)*lightColor` or a 1D colour-vs-distance ramp (marble/jade). Works for animated meshes (regen map), unlike painted thickness maps.
- Pitfalls: convex-only (concavities mis-measured; depth peeling or sum back-face minus front-face distances fixes); single sample shows back-side detail through the front, so blur/multi-tap it. Shrink-fix edge artifacts by pushing depth-pass verts along normal (`P += N*grow`). Store depth as float/packed (legacy: 8-bit depth too coarse).
- Texture-space diffusion: render mesh with `pos.xy = uv*2-1`, light into a UV light map, blur it, reapply as texture. Decouples shading cost from screen res; needs unique, roughly uniform UVs (non-overlapping).
- Per-channel blur widths fake wavelength-dependent scattering: red widest (7-tap Gaussian weights ~0.006/0.061/0.242/0.383 for R, narrower G/B); taps spaced 2 texels apart to use bilinear. Bake shadows into the map for soft shadows; blend blurred light with sharp albedo.
- Modern: screen-space separable SSS (Jimenez), pre-integrated skin LUT (curvature x NdotL), diffusion profiles, thickness/translucency maps for thin objects.

## Ambient occlusion and bent normals [GG1-17]
- Precompute per-vertex/texel accessibility (unoccluded hemisphere fraction) and average unoccluded direction B (bent normal) by ray casting ~512 cosine/hemisphere rays; lighting-independent, so the environment can change.
- Rays by rejection sampling: random in [-1,1]^3, reject if len>1 or dot(N)<0, normalise. Accessibility = unoccluded/total; B = normalised sum of unoccluded dirs (B may itself be occluded; ignore).
- GPU bake alternative: sphere of 128-1024 shadow-mapped lights, accumulate average (uniform sphere distribution, not lat/long which clusters at poles). Fix streaking by forcing shadow=0 where N·L<0. Accumulate bent normal as `L*shadow` in float (fp16 sum loses precision).
- Runtime: `color = accessibility * blurredEnv(B)`; blur radius grows with accessibility (`width=sqrt(acc)`), via mip/derivative-based lookup. Plain `albedo*acc` needs no shaders; multiply by texture. Add a few real lights for key light and speculars.
- Animation: bake AO for reference poses and interpolate by pose. Static AO does not respond to moving occluders.
- Modern: SSAO/GTAO/HBAO, RTAO, baked AO + bent normals in lightmaps; use bent normal for diffuse IBL and specular occlusion.

## Spatial BRDFs [GG1-18]
- SBRDF = per-texel BRDF parameters. Lafortune lobes: `f = rho_d + sum_j rho_s,j * (Cx*ux*vx + Cy*uy*vy + Cz*uz*vz)^n`, evaluated in tangent space (z = normal); 1-3 lobes enough.
- Cx=Cy=-1, Cz=1 gives Phong; |Cz| < |Cxy| off-specular; Cx,Cy>0 retroreflection; opposite-sign Cx,Cy gives thread/scratch anisotropy. 7 values/lobe (rho RGB shared Cx,Cy,Cz,n).
- Storage: diffuse tex + per-lobe albedo tex + per-lobe (Cx,Cy,Cz,n) tex; 8-bit C needs scale/bias (range about +-1.1; `*96+128`). Never bilinear-filter the C/n texture (sparkles); point-sample it.
- Env lighting: pre-convolve env map with Phong lobes of n = 0,1,4,16,64,256 stored as cube mip chain (n -> LOD); lookup dir = C*view-dir reflection `p(wr)`, scaled by lobe magnitude and N·p. RGBE to hold >1 radiance. Diffuse via an irradiance map indexed by N.
- Modern: this is prefiltered-env-map + roughness->mip (split-sum IBL); channel-packed material textures (GGX params) replace Lafortune.

## Localised image-based lighting [GG1-19]
- Parallax-corrected cube maps: pass transform of a unit "room" box; take the reflection ray from the shaded point in lighting space and intersect with the unit sphere (quadratic solve), then look up cube with the hit position (as direction) in place of R. Reflections scale/shift with position.
- Debug: default red when point is outside the volume (no valid intersection).
- Fresnel via Schlick `F = F0 + (1-F0)(1-N·V)^5`; exponent lower gives lacquered look, 4 = two multiplies. Metals: tint by colour, skip Fresnel (or little); dielectrics: Fresnel, white. Use unbumped N for Fresnel to suppress edge sparkles.
- Diffuse IBL: preconvolved irradiance cube indexed by N. Localising it is wrong away from probe centre (baked hemisphere); fine because low frequency, or blend between several maps.
- Shadows: pick brightest direction in the env map for a shadow-map/volume; contact shadows (projected, depth-free, 8-bit) matter most; keep small ambient so objects do not vanish.
- Same transform with proxy box geometry can draw the room as background; works best near box centre. Watch DX vs GL cube "up" (flip y).
- Modern: box/sphere-projected reflection probes with blending, SSR; the box-intersection ray is `t = min over slabs`, cheaper than sphere.

## Texture bombing [GG1-20]
- Break UV into grid cells (`cell = floor(uv*scale)`), place a sprite (or procedural shape) at a random offset per cell; randomness from a small NEAREST-filtered noise texture sampled at `cell*smallScale` (scale > 1 texel apart), CLAMP wrap.
- Offset in [0,1) means a sprite spills only up/right, so each pixel checks 4 cells (self + left, below, below-left); sprite must fit in a cell (opaque part in diameter-1 circle if rotated, scale only downward).
- Overlap: give each cell a random priority (w) and keep highest; initial priority > 0 gives per-cell rejection probability and varying density. Loop for multiple sprites per cell (offset random-lookup coords), or atlas several sprites in a row picked by random z (>=2 px border; larger/mip-aware padding, clamp max mip).
- Min-filter pitfall: mip-filtered random texture changes LOD at cell borders (dependent read derivatives jump): use NEAREST/LINEAR no-mip. Use LINEAR only for animated positions.
- Perf: move final colour fetch out of the loop (store coords, sample once) for procedural shapes; a daisy shader was 8 tex + 44 ALU. 3D bombing needs 8 cells.
- Extras: density map for artist control; time-varying seeds; Voronoi/cellular (priority = squared distance, ~3 points/cell with scale sqrt(3) to hide grid; not exact Voronoi).
- Modern: Worley/cellular noise, hex-tiling/stochastic texture sampling (de-tiling), instanced decals.

## Fast third-order texture filtering [GG2-20]
- Cubic B-spline in 1D = 2 linear fetches: weights `g0=w0+w1, g1=w2+w3`, offsets `h0 = i-1+w1/(w0+w1)`, `h1 = i+1+w3/(w2+w3)`; result `lerp(tex(h1), tex(h0), g0)` (valid because weights same-signed). Tricubic 64 taps = 8 trilinear fetches; bicubic = 4 bilinear.
- Weights depend only on frac(x*size): precompute `h,g` in a 128-entry 1D 16-bit texture (GL_REPEAT), or compute analytically in-shader.
- B-spline smooths (does not interpolate); Catmull-Rom interpolating variant has negative weights so the trick does not apply directly.
- Same filter gives continuous 1st/2nd derivatives (gradients, curvature) from raw data without storing gradients (volume rendering).
- Mipmaps: shader needs actual texel size per fragment; legacy "meta-mipmap" texture encodes level size. Modern: `textureSize`/`textureQueryLod`/`textureGrad`.
- Modern: used for lightmap/shadow/volume magnification, smooth upscaling; Catmull-Rom 9-tap bicubic for TAA resolve.

## High-quality antialiased rasterization [GG2-21]
- Tiled supersampling: render each tile at ssx*ssy res, downsample with a wide separable filter, accumulate into the final image; escapes MSAA's box-1px filter and low sample counts. Combines with MSAA and multipass DoF/motion blur.
- Good default filter: 2x2 Gaussian (radius 2-5 px typical for film: Catmull-Rom, Lanczos, Mitchell). Regular samples need more samples than stratified-stochastic.
- Padding: tile output padded by filter radius (ceil(radius+0.5) - round up); out-of-tile samples treated as black (border colour) so neighbours sum in overlap; pad the image the same way (-0.5).
- Even vs odd supersample rates differ: even puts the pixel centre on a sample boundary, odd on a sample centre; include any source sample the filter overlaps (ceil).
- Two-pass separable (rows then columns); generate unrolled shader with constant weights/offsets; fp32 targets.
- Modern: TAA/jittered accumulation with Gaussian/Blackman-Harris weights, offline render via tiled/accumulated frames; `ddx` conservative sizes.

## Fast prefiltered lines [GG2-22]
- Lines have infinite bandwidth; fix by convolving with a symmetric low-pass filter. Convolution depends only on distance to the line, so precompute into a 1D table (32 entries enough), indexed by normalised `d` (1 on the line, 0 at distance w/2+R).
- Filters: Gaussian radius 2 px, sigma^2 = 1 for thick lines; box radius 1 for thin lines (Gaussian looks soft).
- CPU line setup: transform endpoints to window space; make 4 edge equations `ax+by+c` (2 sides, 2 end caps); pixel shader evaluates 4 dot products, discards if any < 0.
- Intensity = `table[min(d0,d2)] * table[min(d1,d3)]` (sides x caps); ~10 asm instructions.
- Rasterise conservatively: fat quad/lines of width `2*(w/2+R)`, extend ends by w/2+R. Output intensity to alpha and blend; different-coloured lines need back-to-front (sort by midpoint heuristic), same colour is commutative.
- Use: antialias polygon discontinuity edges by redrawing silhouettes as prefiltered lines (needs explicit edge lists).
- Modern: analytic coverage in fragment shader (SDF of segment, `saturate(0.5 - dist)`), screen-space line quads; same idea as SDF text/vector AA.

## Hair animation and rendering (Nalu) [GG2-23]
- Control-hair pipeline: simulate few hundred control hairs, smooth (Bezier from per-frame tangents, 7 -> 36 verts), then interpolate to thousands (4,095 hairs, 123k verts) via barycentric weights on scalp triangles; rebuild dynamic VB every frame.
- Dynamics: Verlet particles, iterative distance constraints (length preserved), segment length growing away from scalp. Collisions against sphere rig; use "pearls" (spheres on particles) so long segments cannot straddle spheres. Cloth reuse for fins blended with skinning by painted weight map.
- Marschner hair BSDF: paths R, TT, TRT. Each `S_P = M_P(theta_i,theta_o) * N_P(theta_d,phi_d)/cos^2(theta_d)`; tabulate M and N in 128x128 8-bit textures (or fp16) - 2 textures after assuming M_TT = M_TRT. Use sin of angles (no acos); `cos theta_d` from vectors projected perpendicular to the tangent.
- Opacity shadow maps: store optical thickness sigma at 16 light-space slices (4 RGBA targets via MRT, one pass; slice i adds only hair with z < z_i); lookup interpolates the two nearest slices, `T = exp(-k*sigma)`; interpolation weights from the vertex shader.
- Solid-geometry hair: use wrap `(wrap + N·L)/(1+wrap)` for self-occlusion. Shadow maps alias on hair; stencil volumes are intractable.
- Modern: Marschner/d'Eon/Karis fibre BSDF analytic, strand cards or tessellated strands, deep opacity maps, ordered-independent transparency; GPU compute simulation (e.g. TressFX style).

## 3D LUTs for colour transforms [GG2-24]
- Any per-pixel, spatially independent, reasonably continuous colour op chain collapses into one 3D texture lookup (hardware trilinear): cost independent of operator count/complexity.
- Build LUT with no special code: take a 3D identity lattice as a proxy "image", run it through the grading pipeline, upload as 3D texture. 32^3 (256x128 px) ~100x cheaper than full 2048x1556; 2^3 enough for primaries/secondaries grading. Bake once, reuse across video frames.
- Edge pitfall: sample between outer texel centres: `uvw = c*(N-1)/N + 0.5/N` (scale/offset); 8-bit uncorrected 32^3 equals clamping to [4..251]. Negligible only for 4096-entry 1D LUTs.
- 8-bit LUT storage bands; use 10-16-bit. 1D LUTs suffice for curves/gamma/levels, not channel cross-talk (luminance, saturation, hue).
- HDR: pick a ceiling (e.g. ~13.5 in Cineon-derived linear), floor usually 0; wrap 3D LUT with 1D "shaper" LUTs (log-ish) in/out so samples cluster in dark/perceptual range.
- Modern: standard in tonemapping/grading (16^3-33^3 `.cube` LUT, log shaper, ACES), also for sampling bake of expensive curves.

## GPU image processing in Apple Motion [GG2-25]
- Gather maps well (convolution, colour ops, image-in/image-out); scatter, histograms, sequential scans (sliding box filter), per-pixel RNG seeds, heavy branching do not.
- Bilinear filtering is "free" but at 1:1 mapping rasteriser texcoord error softens images repeatedly: use NEAREST for 1:1 blits (or subdivide quads and precompute coords).
- Alpha fringes: bilinear on straight alpha bleeds colour of transparent pixels; use premultiplied alpha in the pipeline (blur needs it; colour correction needs straight - unpremultiply with epsilon denominator `/(a + eps)`, since div-by-zero NaN differs per GPU).
- Precision: 8-bit accumulation bands; use fp16 targets for motion blur accumulation. (legacy: pack 8.8 fixed point into two 8-bit channels.)
- Engineering: keep a CPU reference implementation to separate algorithm vs shader bugs; hit resource limits (instruction count, dependent-read depth) -> push math to vertex stage, multipass as last resort; debug by outputting intermediate values to colour.
- Modern: compute shaders do scatter/histograms via atomics and shared memory; float16/32 render targets standard.

## Improved Perlin noise in the shader [GG2-26]
- Noise contract: repeatable per lattice point, known range [-1,1], band-limited, no visible repetition, translation-invariant. Hash via 256-entry permutation table, then 3D gradient from 8 distinct gradients (16-entry table); dot(gradient, fractional offset); trilinear blend of 8 corners.
- Use the quintic fade `t*t*t*(t*(t*6-15)+10)` (C2 continuous); the old `3t^2-2t^3` has discontinuous 2nd derivative, which shows as artifacts in bump/normal use.
- Computed noise beats a baked 3D noise texture: no hardware-linear-interpolation artifacts, huge period, exact match with CPU reference, 4D (animated) for free, no texture memory. Cost: ~50 ALU instrs per 3D sample, so budget it.
- Optimise: fold the 6 chained permutation lookups into one 2D RGBA lookup (256x256 pre-hashed), and bake the permutation into a 256-entry gradient table to drop the last lookup (81 -> 53 instrs, 22 -> 9 fetches). Point sampling + wrap addressing on the tables.
- Modern: integer hash (PCG/xxhash) in-shader replaces permutation textures; use compute-baked tileable 3D noise when ALU-bound.

## High-quality filtering and resampling [GG2-27]
- Subpixel convolution: sample a continuous kernel texture at `(texcoord - sampleCenter)*fact + 0.5`; divide the result by the sum of kernel weights (carry the sum in alpha) so brightness is preserved with sampled kernels.
- Separable kernels (Gaussian, box) go in two 1D passes; huge kernels are tiled across passes with additive accumulation, normalising once at the end. Radially symmetric kernels can be a 1D texture but cost a `length()` per tap.
- Minification: ideal AA = average over the pixel footprint. Approximate footprint with the Jacobian (ddx/ddy of uv): scan the bounding box (`fwidth`), keep samples whose inverse-Jacobian-mapped offset has |x|,|y| < 0.5. Sharper than box anisotropic, but expensive; texture-AA only, edges still need MSAA.
- Magnification: bilinear is blurry. Windowed sinc (sin(pi x)/(pi x) times Gaussian window, sigma ~75% of kernel half-range, e.g. 6 for [-8,8]) keeps detail on photos but rings on hard synthetic edges; use plain Gaussian for synthetic/UI content.
- Shock filter deblur: diffuse against the gradient where 2nd derivative >0 and with it where <0; ~8 passes, magnitude 0.05. Only good for uniform blur (2D imaging), not perspective-textured 3D.
- Tip: textures as function LUTs; pick format for range/precision, scale into [0,1], wrap for periodic and clamp for asymptotic functions, rely on linear filtering, pack several functions into RGBA.
- Modern: Catmull-Rom/B-spline bicubic in 4-9 bilinear taps; Lanczos for resize; FSR/DLSS-style upscalers for real-time; compute shaders for large separable blurs.

## Mipmap level measurement [GG2-28]
- Goal: find which mip levels are actually sampled so unused top levels can be dropped (terrain test: 80-89% texture memory saved with no visible loss). Let the GPU decide, no CPU model of filtering/aniso/driver quirks needed.
- Method: draw the object with a calibration texture whose alpha is 1 only in the level under test (0 elsewhere), alpha test ref 0, colour writes off, count passed pixels with an occlusion query; compare to an un-tested reference draw.
- One calibration texture with alpha ramp over 4 levels; per-test pixel-shader offset/scale (c0 = 0.75, 0.5, 0.25, 0) remaps each level to full [0,1] alpha. Only top ~4 levels matter (100%, 25%, 6%, 1.6% of memory).
- First visible level = highest level whose pixel fraction exceeds a threshold (default 15% of reference); expose threshold as quality/memory knob.
- Amortise: round-robin one object per frame (5 draws: 4 levels + reference); mip needs change slowly. Pitfall: latency causes texture pop; prioritise fast movers. Fill calibration RGB with representative content (drivers may adapt filtering) and false-colour levels for debugging.
- Modern: feedback via a mip-usage UAV/atomic min of `CalculateLevelOfDetail` or sampler feedback (DX12 Ultimate/Vulkan) driving virtual texturing/streaming.

## Realistic real-time skin [GG3-14]
- Skin = specular surface reflection (white, ~6% energy, F0 = 0.028, IOR 1.4) + diffuse subsurface scattering. Phong is wrong: use a physical BRDF (Kelemen/Szirmay-Kalos: `PH*F/dot(h,h)`, Beckmann PH precomputed in a 512x512 texture as `0.5*pow(PH,0.1)`, inverted `pow(2*tex,10)`). Always multiply by N.L, specular colour is white.
- Vary roughness m and intensity rho_s across the face with a map (Weyrich et al. measured per-region values); a constant value looks plastic.
- Diffusion profile R(r) approximated as a sum of Gaussians: 4 suffice for single-layer materials, 6 for 3-layer skin; same 6 variances for R, G, B, each channel weighted differently; weights normalised to sum 1 (colour comes from the albedo map). Red scatters farthest.
- Texture-space diffusion: render irradiance into UV space, blur it hierarchically. Gaussian of variance v2 = Gaussian v1 convolved with G(v2 - v1), so each blur reuses the last: six 7-tap separable passes (taps 0.006 0.061 0.242 0.383 0.242 0.061 0.006) = 84 fetches instead of ~4096. Keep every intermediate blur; final pass sums them with per-channel weights.
- Correct UV distortion with a stretch map (derivatives of world position over uv, per axis, scales tap spacing); clean seams by fading scattering off near texture borders. Single static stretch map is enough for faces.
- Albedo handling: mix pre- and post-scatter, multiply irradiance by `pow(albedo, 0.5)` before blur and again after (sqrt); preserves high-frequency detail (stubble) while bleeding colour. Use sharper normals for specular than for diffuse.
- Energy conservation: scale diffuse light by `1 - integral of specular over hemisphere` (precomputed 2D table over m and N.L); skip it and silhouettes glow too bright against dark backgrounds.
- Thin-region transmission (ears): translucent shadow map storing depth + light-facing UV; sample the convolved irradiance textures at that UV with Gaussian terms `exp(-d^2/v)` for thickness d (correct d by cos of normal angle); fade out where UVs coincide to avoid double counting.
- Cost: whole 8800 Ultra for a full-screen face; scale by dropping Gaussian count and texture resolution for distant characters. Bloom bonus: nonseparable bloom approximated by 2 Gaussians.
- Modern: separable screen-space SSS (Jimenez) with a pre-fitted sum-of-Gaussians kernel; burley/normalised diffusion profiles; pre-integrated curvature LUT for cheap SSS on mobile; compute shaders for the blur chain.

## Playable Universal Capture (facial performance playback) [GG3-15]
- Capture a performance as animated diffuse albedo (3 HD cameras merged, markers removed) in ambient light, plus mocap-driven skinning; use a separate high-detail normal map and SSS shading at runtime (baked AO is in the albedo).
- Compress frames with PCA via SVD: rows = pixels, columns = RGB-channel samples of each frame; keep top C components (16 gave a usable result, from 10,644). Decompress = small matrix multiply per frame: C component textures sampled + per-frame weights in uniforms.
- Variable PCA: assign more components to perceptually important regions (eyes, mouth: 88 comps) and fewer to back of head; hardcode regions in the shader. 512x512 stored in a 512x2048 texture (4 MB); 5,672 frames = ~0.8 MB weights + 0.6 MB bone anim.
- Operations are linear in compressed space: blend PCA weight vectors of two clips instead of full frames; supports motion graphs / move trees for facial animation and random access.
- Pack weights into 8-bit textures with range mapping; for long clips use out-of-core SVD or fit on a frame subset and project the rest.
- Modern: blendshape/neural face rigs, wrinkle-map blending, or compute-shader decode; same PCA idea survives in animation/texture compression.

## Vegetation animation and shading (Crysis) [GG3-16]
- Wind: per-instance world-space wind vector summed from directional/omni wind sources with attenuation (like lights), plus per-instance stiffness; keeps per-vertex cost constant regardless of source count.
- Main bending: displace xy along wind scaled by normalised height `fBF=(h*bendScale+1)^2`, then renormalise to preserve original length (spherical limit); too much bend breaks the illusion.
- Detail bending driven by artist vertex colours: R = edge stiffness, G = per-leaf phase, B = leaf/branch stiffness, A = baked AO. Edges bend along the normal xy, leaf flutter along z.
- Cheap waves: triangle waves smoothed with `x*x*(3-2x)`, four vectorised waves with incommensurate frequencies (1.975, 0.793, 0.375, 0.193); object/branch phase from world position avoids synchronised motion.
- Shading: foliage double-sided; alpha test for leaves, blend for grass; grass shaded per-vertex (fill rate). Fake thin-surface SSS: `-N.L` back-lighting wrapped `*0.6+0.4`, times view alignment `(E.-L)^4`, times artist thickness map (~128x128). Ambient = hemisphere lerp on normal.z times baked AO.
- Alpha-test edge aliasing: smooth in post using depth-based edge detection and rotated bilinear taps (legacy: no alpha-to-coverage). Share a unified shader library with four hooks (init, per-light, ambient, finalise) to cut permutations.
- Modern: alpha-to-coverage + TAA, vertex animation in mesh/compute shaders, wind texture (flow map) for fields, GPU instancing and LOD cross-fade.

## Multiple specular reflections and refractions via layered distance maps [GG3-17]
- Store scene around a reference point as cube maps with distance (alpha) + normal + material; layers from depth peeling (or simply front/back faces of the reflector + one diffuse layer). Store world distance, not depth, so lookups don't depend on face orientation.
- Ray trace in the fragment shader: (1) linear search with uniform steps in texture space along the projected segment s..e (not uniform in ray parameter), detect overshoot/undershoot pair by comparing |l| vs stored |l'|; (2) secant refinement between the pair via a linear interpolation of the surface chord, keeping one over and one under, exact for planar surfaces.
- Pitfalls: step bigger than a texel misses thin objects and later secant steps cannot recover; texel-sized steps are safer (15/10 vs 80/10 linear/secant steps compared); undersampled grazing surfaces smear.
- Min/max distance per layer: intersect with spheres of those radii to shorten the march (25 -> 50 fps).
- Multi-bounce: continue from hit with stored normal; sign of IOR encodes reflector(<0)/diffuse(0)/refractor(>0); Fresnel Schlick `F = Fp + (1-Fp)(1-N.R)^5` with Fp from n and extinction k; refraction weight 1-F. Dynamic loop with early termination makes extra bounces nearly free.
- Modern: screen-space reflections + box/parallax-corrected reflection probes, or hardware ray tracing / DXR; this is a precursor of SSR with HZB and of probe-based tracing.

## Relaxed cone stepping for relief mapping [GG3-18]
- Per-pixel displacement: transform view ray to tangent space, march in uv within a depth texture. Linear search is slow and can miss thin features; binary search alone misses large features (must start on a bracketing pair).
- Cone map: each texel stores cone ratio w/h (one channel, clamped to 1.0 so 8-bit works); the ray leaps to the cone boundary each step (space leaping), pairs with depth in a luminance-alpha texture, or in the blue channel of a normal map.
- Relaxed cones are wider: a ray may enter the surface but never exit within the cone, so it hits at most once. Bigger leaps, fewer steps; follow with a binary search between the last two points. ~15 relaxed steps is enough for typical height fields; conservative cones need many more.
- Use `saturate()` on step distance so the ray stops at the first texel whose depth is below the ray; if steps run out, binary search from the last point so thin features are not skipped.
- Cone maps built offline in O(n^2): for each texel, trace to every other texel's height and take min ratio at the second intersection. Same map accelerates self-shadow rays.
- Never use regular mipmaps on cone maps (averaging breaks the conservative bound): build minima manually or sample nearest.
- Depth scale and tiling are just ray-direction changes and don't affect the cone map.
- Modern: parallax occlusion mapping with fixed/adaptive steps, or tessellation/displacement; cone/relaxed-cone maps still fit lowest-cost ray-marched detail.

## GPU importance sampling of environment lighting (filtered IS) [GG3-20]
- Monte Carlo IBL in one shader: `L ≈ 1/N Σ Li(u)·f(u,v)·cosθ / pdf(u)`, with samples drawn from the BRDF lobe so `f·cos/pdf` mostly cancels (don't evaluate the full BRDF).
- Phong lobe sampling around the reflection vector: `θ = acos(ξ1^(1/(n+1)))`, `φ = 2πξ2`; build xyz in specular space, then rotate specular→tangent→world.
- Use a low-discrepancy set (Hammersley: `(i/N, radicalInverse2(i))`), precomputed as shader constants. The same set every pixel causes deterministic "ghost reflections", fixed by the next point, not by noise.
- **Filtered importance sampling**: each sample reads the env map at the mip level that matches its solid angle, `Ωs = 1/(N·pdf)`, so `lod = max(0.5·log2(w·h/N) − 0.5·log2(pdf·d(u)), 0) + 1` (+1 = slight overlap, smoother). About 20–40 samples look converged; non-BRDF filters (mips) trade noise for bias.
- Needs mips averaged over the whole sphere: per-face cube mips break it. The authors use dual-paraboloid maps scaled by b=1.2 to pull in the opposite hemisphere, with distortion `d(u)` from the mapping's Jacobian.
- Diffuse via spherical-harmonics irradiance; importance-sample only the glossy lobe.
- Modern: split-sum prefiltered radiance cubemaps plus a BRDF LUT for runtime. Keep filtered IS for prefilter generation (GGX lobe, `lod` from `pdf`) and fully dynamic materials or environments.

## Deferred shading in practice (Tabula Rasa) [GG3-19]
- Why deferred: forward lighting is O(lights×bodies) CPU light assignment plus O(n) passes; deferred makes lighting cost independent of scene complexity, lights each visible pixel once per light, and decouples material shaders from light shaders (a new light type took 3 days).
- G-buffer is the only contract between material and light shaders: hide channel layout behind `set/get` functions and one `initGBuffer()` so layouts change without touching shaders. Store generic, light-agnostic attributes; normals in view space as 2 channels (z from sign + unit length).
- Accumulate light into **two** additive targets (diffuse, specular): `final = albedo·Ldiff + Lspec`, resolved in one fullscreen pass that also does fog and edge AA. Light shaders never fetch albedo, specular can be switched off, and the buffers feed HDR/bloom.
- Cut lit pixels: tight light volumes (sphere/cone/box, fullscreen only for global lights), `GREATER` depth test with front-face culling (fine while volumes don't cross the far plane), stencil-mark sky/unlit pixels while drawing opaque geometry for free. Extra stencil-only passes didn't pay off. One or two coherent dynamic branches (distance to light) beat many.
- Resolution-independent edge AA: compare the max vs min depth-gradient change over the 8 neighbours (ratios, not absolute thresholds) plus normal cosine deltas → weight 0..1 → blend with 4 bilinear taps from pixel center to corners.
- Transparency: forward pass for blended geometry (lighting mismatch). Hair and flora use alpha-test/`clip` inside the G-buffer so they get shadows. The depth buffer enables soft particles, water auto-shoreline and refraction that rejects foreground pixels.
- Stable directional shadows: one large ortho map (PSM/TSM quality swings with light/eye angle), snap the light position to shadow texels and quantise its direction. Pool and reuse shadow maps, flag static/dynamic lights and geometry, and amortise rebuilds over frames (1–2 per frame).
- Bandwidth scales with pixels (1280×1024 up to 66% slower than 1024×768). Allocate MRTs first and back to back, and keep material channels minimal.
- Modern: tiled/clustered deferred or Forward+, octahedral normals, depth-reconstructed position, TAA instead of edge AA, cascaded/virtual shadow maps.

