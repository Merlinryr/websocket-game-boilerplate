# Natural effects & geometry

Rules from GPU Gems; tags → [index.md](index.md). "Modern:" bullets are later additions, not from the book.

## Sum-of-waves water simulation [GG1-1]
- Surface = sum of N waves; each has wavelength L, amplitude A, speed S, direction D. w=2π/L, phase φ=S·2π/L; h=A·sin(D·(x,y)·w+t·φ). Use ~4 waves for vertex displacement, ~15 for the normal map (fine waves dominate perceived realism).
- Speed from dispersion: w=sqrt(g·2π/L) (g=9.8). Pick wavelengths in [0.5,2]×median, keep A/L constant (artist sets median A and L), directions random within a cone about the wind direction.
- Analytic normals, no finite differences: for a heightfield, tangent T=(1,0,∂h/∂x), B=(0,1,∂h/∂y), N=(-∂h/∂x,-∂h/∂y,1); derivative of sum = sum of derivatives.
- Sharp crests/wide troughs: Gerstner waves, lateral offset xy += Q·A·D·cos(...), z = A·sin(...); Q∈[0,1] artist steepness, per wave Qi=Q/(wi·Ai·numWaves). Qi·wi·Ai>1 makes loops at crests. Cheaper alternative: (sin*0.5+0.5)^k.
- Normal-map waves: accumulate into a small (256²) tiling render target; texture stays tileable only if the rotation/scale of each wave is integer in texel space; wavelength 4 texels..TEXSIZE (<4 texels turns sawtooth). Directional only (circular breaks tiling).
- 8-bit precision: normal xy amplitude ≤ numWaves·kAmpOverLen·2π, so accumulate normalised and rescale by that constant at use, else shallow normals quantise to 0.
- Fade waves out by mesh edge length (Nyquist: vertex spacing ≤ λ/2) per vertex, so any wavelength is alias-free at any tessellation; also attenuate by depth so waves die at the shore (vertices never go below terrain).
- Per-vertex authoring: store bottom depth in vertex z; depth drives opacity, reflection strength, wave amplitude; vertex RGB = overrides (transparency / reflection / Fresnel limit).
- Local env map: project reflection onto a sphere radius r centred on the pool: ray-sphere intersection, corrected eye vector = hit−C (about 5 ALU ops).
- Modern: FFT ocean (Tessendorf) in compute for large seas, Gerstner/sum-of-sines for stylised; texture-LUT sines are slower than ALU now.

## Underwater caustics [GG1-2]
- Backward ray approximation: per floor point, cast a vertical ray up, take the water-surface normal there, refract (Snell n1 sinθ1=n2 sinθ2, IOR air/water 1/1.33) and use the result to index a "sun" light map. Both forward and backward real photon tracing waste 95%+ of rays.
- Cheap trick: visually near-identical to skip Snell; use the wave normal (from the analytic gradient of the wave function) as the ray direction and intersect the floor plane: p = P + N·((planeD − P.z)/N.z).
- Use that intercept as dependent-read UV into a caustic light texture, add (additive pass) on top of the ground texture; per-pixel avoids dependence on mesh granularity.
- Fade effect with depth (water ~20-23% absorption per metre) and with screen-space depth/distance to avoid aliasing.
- Two options: screen-space procedural (pays only for visible pixels) or texture-space render target (constant cost, resolution choice is awkward).
- Modern: animated caustic texture projected from the sun (tiled, flowing UV pair min/multiply), or light-space caustic photon splatting/ray-marched refraction.

## Skin shading with HDR environment lighting [GG1-3]
- Light skin from a photographed HDR panorama: precompute a cosine-convolved diffuse cube map (index by normal) and a roughness-blurred specular cube map (index by reflect vector). Keeps the brightness range real (no clamped LDR lights).
- Per-vertex hemispherical occlusion term (stochastic raycast offline), multiplied into diffuse; compensates for env maps being valid at a single point.
- Cheap subsurface/rim fake: one colour map with the SSS baked in, plus silhouette terms from (1−N·V), (1−N·V)² that tint diffuse and add a backlight lookup via view vector (rim "peach fuzz"/blood transmission).
- Pack data: tangent-space normal in RGB, specular mask in A; separate texture for rim attenuation; output alpha = haze for silhouette bloom.
- Pitfall: environment-only lighting is hard to art-direct (bump barely visible); hybrid is better: look up diffuse/spec cubemaps with the smooth normal, apply bump through a primary light direction.
- Procedurally generate vertex shaders from character setup + fragment inputs requested (avoid permutation hand-writing).
- Modern: prefiltered IBL (split-sum), pre-integrated/screen-space/texture-space SSS (separable Gaussian sum), AO baked or SSAO/RTAO.

## Character animation: morph targets + skinning [GG1-4]
- Parallel morph targets: store per-target deltas (pos, normal, tangent) vs. neutral, add weighted deltas: p = p0 + Σ wi·Δpi; renormalise normal, re-orthogonalise tangent (t −= dot(t,n)n).
- Vertex input limits capped Dawn at 5 simultaneously active targets out of 50; CPU remaps the active targets to fixed vertex streams so no mesh re-upload (legacy: attribute count; modern: compute/SSBO sparse deltas).
- Artists model full expressions (eyebrow crease etc.) as targets rather than composites of elemental blends; limit simultaneous active ones in authoring.
- Skinning: 4 bones/vertex, weights sum to 1, bone matrix = world · inverse(bind). Accumulate-matrix skinning: M = Σ wi·Bi once (16 mul + 12 add), then one mat-vec for position, normal, tangent: much cheaper than skinning each attribute (non-uniform scale: inverse transpose).
- Keep a bind pose with limbs separated to avoid creases; plain linear-blend skinning loses volume at joints, use morph targets/corrective shapes there.
- Modern: compute-shader skinning with cached output; dual quaternion skinning; blend-shape SSBOs.

## Improved Perlin noise [GG1-5]
- Replace the cubic fade 3t²−2t³ with the quintic 6t⁵−15t⁴+10t³ (C2 continuous): removes grid artifacts in derivatives/bump mapping. A 256-entry 1D LUT texture makes it free in a shader (legacy; ALU is cheaper now).
- Gradients: use the 12 cube edge-centre vectors (±1,±1,0 and permutations); pad to 16 (repeat 4) so a hash gives a 4-bit index. Evenly spread directions matter more than many; dot products reduce to adds (x+y).
- Hash by permutation table lookup (256 entries) of integer lattice coords; typical use: fBm/turbulence sum Σ|noise(f·p)|/f, stripes for marble.
- Fake 3D noise cheaply: small tileable 8³ volume trilinear-sampled, hidden-tiling broken by a low-frequency copy driving a phase/rotation of the fine pattern.
- Bump without neighbour vertices: finite-difference F per pixel (eps small), N = normalize(N − ∇F). Trade-off: 4 noise evals.
- Cap octaves below pixel frequency to avoid speckle/shimmer; procedural textures stay crisp at any distance.
- Modern: simplex/gradient noise hashing in ALU (PCG/integer hash); 3D noise textures for volumes.

## Real-time fire and smoke [GG1-6]
- Video-sprite flames outperformed procedural particles and 2D-distortion fire: store 64 frames in a 3D texture, advance z = animation, free inter-frame blend.
- Hide repetition: own quads (not point sprites) so U/V flip is possible, mix two animations A/B at varying ratios, random start phase and rotation.
- Blending: additive saturates to white and kills colour, so use alpha blending with back-to-front sort (few hundred particles, negligible). Smoke needs alpha, not add.
- Motion: bind particles to emitter by decaying weight so flames follow a moving character; smoke simulated separately.
- Perf: huge overdraw. Render fire into a quarter-res off-screen buffer and composite (~4x fewer blends); trim sprite quads to the visible shape (up to 1/3 wasted texels).
- Depth test off-screen layer vs scene using a low-res depth copy.
- Post: glow = separable 8-wide box blur added; heat shimmer = RG of a "heat" buffer as UV offset; grain optional.
- Modern: flipbooks with motion vectors, soft-particles (depth fade), GPU compute particles, fluid sim/volume rendering.

## Waving grass [GG1-7]
- Grass object = 3 crossed quads (star) with a clump texture (stems in alpha, tinted RGB); looks dense from all angles. Alpha blend sorted back-to-front with z-test/write (legacy; modern: alpha-to-coverage).
- Wind animation options: per cluster (CPU wind vector as constant to move top vertices; undistorted, but many draws, visible cluster sync); per vertex (one draw call, sin of world position gives travelling gusts, but quad distorts and looks homogeneous); per grass object (store object centre in vertex data, animate from it: no distortion, local variation, one draw call). Prefer the third.
- Only move top vertices (weight by height/UV.v); keep displacement subtle to avoid stretched quads.
- Sum several sines at different frequencies/phases using position as input for gust fronts and chaos.
- Modern: GPU-instanced blades (compute culled), noise/flow-map wind texture, per-blade bend and LOD.

## Diffraction shader (CD, holograms) [GG1-8]
- Grating with spacing d: constructive wavelengths λ = d·|u|/n, n=1,2,…, where u = sinθ_light − sinθ_view = dot(halfVector, tangent) (grating direction = tangent).
- Sum, for each n with λ in the visible 0.4-0.7 µm range, the colour of λ; per-vertex or per-pixel; loop over small n range.
- Wavelength→RGB: three Gaussian-like bumps, bump(y)=exp(−C·...) , e.g. C=4 (cheap rainbow map); better to use a 1D LUT of the real spectrum.
- Add anisotropic highlight for u≈0 (specular along the groove direction, weighted by normal component of half vector); add Fresnel clear coat for CD.
- Requires a tangent vector along the grating; works on any mesh.

## Botany scene management and grass layers [GG2-1]
- Plant on a camera-centred fixed world grid per layer (grass, clutter, trees); cells entering the grid are planted deterministically (seeded RNG per cell) and discarded on leaving, so no per-plant storage.
- Planting: scan-convert eligible ground polygons (slope/material tests, clip to polygon and cell) instead of random down-rays, which waste time on sparse cells. Use an AABB tree; can be precomputed and compressed.
- Grass: camera-facing billboard clumps, one VB/IB per cell per layer, one draw call per cell; vertex shader expands corners with camera right/up vectors in world space.
- Order-independent fade: dissolve (alpha × noise texture, alpha-test) with a per-cell test threshold from distance, instead of sorting; optional alpha-blended feather pass for nearest cells (legacy: modern use alpha-to-coverage).
- Variation via texture atlas + per-vertex tint (Perlin noise); light grass with the ground normal (smoothly interpolated, or up) so it matches terrain; wind term also brightens/darkens.
- Trees (SpeedTree-style): trunk mesh + leaf billboard clumps, LOD by fewer/larger billboards, pack all tree textures in one atlas, final LOD a billboard with several view-angle images blended; designers tune LOD distances per instance.
- Shadows: sample sun-ray occlusion at planting time and tint vertex colour toward ambient.

## Terrain via GPU geometry clipmaps [GG2-2]
- Terrain = L nested grids (clipmap levels) centred on the viewer, each n×n (n=2^k−1, e.g. 255) with height in a 1-channel float texture per level, only xy in constant vertex data.
- Draw each level as a ring of 12 m×m blocks (m=(n+1)/4) plus trim/fixup strips and degenerate triangles on the outer border (avoid T-junctions); reuse one canonical block VB/IB translated/scaled; frustum cull blocks on CPU with [zmin,zmax]; 16-bit indices, SHORT2 xy.
- Seams/popping: blend geometry near the outer edge of each level to the next coarser one, α=clamp((max(|x−vx|,|y−vy|)−(n/2−w−1))/w), w=n/10; z' = (1−α)zf + α·zc; store zc−zd packed with zf in the same float to save texture fetches.
- Update incrementally using toroidal (wrap) addressing; only the L-shaped region is rewritten each frame, coarse-to-fine, using 4-point interpolatory subdivision upsampling + residuals (decompressed or synthetic Gaussian noise).
- Normal map at 2× vertex resolution computed from elevation per level; blend with the coarser normals using the same α; colour by height-LUT.
- Perf: 130 fps at 60 Mtri/s on a 216000×93600 terrain; vertex texture fetch was the bottleneck (legacy).
- Modern: same structure with compute-driven updates, tessellation/mesh shaders, virtual-texturing heightmaps.

## Geometry instancing [GG2-3]
- Problem: CPU limits to a few thousand draw calls per frame; many small objects must be batched. Abstract the renderer behind a GeometryBatch (packet + per-instance attributes) with Commit/Update/Render, sort batches by render and texture context.
- Static batching: pre-transform all instances into one VB; fastest, any GPU, but big memory, no LOD, skinning or motion.
- Dynamic batching: stream transformed instances each frame; slowest, but supports skinning/anything. Choose between big enough buffer or interleaved stream/flush.
- Vertex-constant instancing: replicate the mesh N times in a VB with an instance index per vertex, per-instance matrix/colour in constants (~50-100 instances, using quaternion+scale saves constants); no skinning (legacy).
- Hardware instancing: stream 0 = mesh, stream 1 = per-instance data with divisor; minimal CPU/bus cost, most flexible.
- Modern: DrawIndexedInstanced with instance buffer/SSBO, indirect draws + GPU culling, bindless materials.

## Segment buffering [GG2-4]
- Merge many instances into one VB/IB (world-space, spatially ordered) so a frustum-culled range can be drawn as a few contiguous segments instead of individual draw calls; keeps nonrepetitive look and culling without re-uploading.
- Order instances with a k-d tree depth-first traversal so spatially close instances are adjacent; build once at load.
- At render: collect visible instances, merge adjacent ranges into runs, and issue one draw per run.
- Needs identical render state: use texture atlases (esp. with lightmaps) to unify.
- Modern: indirect multi-draw + GPU culling supersedes it; the spatial ordering still helps cache/locality.

## Multistreaming vertex data [GG2-5]
- Split vertices into per-purpose streams: G (pos/normal/colour), T (UVs, tangents), A (bone weights/indices), I (instance data); bind only the subset a pass needs (z-pass = G only, optionally +A/+I).
- Skip streams for disabled effects on low-end tiers (drop UV sets) to save memory and bus bandwidth; keep the active stream count low (1-4).
- Keep mesh resources API-neutral (separate arrays per component, ref-counted, loaded async); a "vertex processor" converts them to GPU layout at load time.
- Pad hot streams to cache-friendly sizes (G = 32 B/vertex); use 16-bit indices unless >65535 vertices.
- Lightmap UVs are unique per instance, so they break instancing: reserve them for large unique meshes (terrain, walls).
- Animation in a z-prepass rarely pays off (few pixels differ); skip stream A there.
- Modern: same idea = separate position-only vertex buffer for depth/shadow passes plus pull-model/SSBO attribute fetch.

## Hierarchical occlusion queries (coherent culling) [GG2-6]
- Naive per-object query + wait stalls CPU and starves GPU; hierarchical stop-and-wait still stalls and adds interior-node queries.
- Use last frame's visibility as the guess: previously visible nodes are rendered immediately without waiting; verify via the query later.
- Query only previously visible leaves and the largest occluded nodes (skip children of occluded parents); interior visible nodes "pull up" visibility from children, so query count scales with visible objects, not scene size.
- Traverse front-to-back with a priority queue (distance) plus a query queue polled after each node; render only if not already drawn this frame (frameID).
- Pitfalls: bbox clipped by near plane yields zero fragments, so mark visible without querying if any vertex is nearer than the near plane; query box must conservatively cover the object.
- Tuning: visibility threshold of ~10-20 px for approximate culling; assume visibility for N frames to cut queries ~Nx; for previously visible leaves query with real geometry instead of the box; no benefit in low-occlusion scenes (disable).
- Reported speedup 4x vs frustum culling only, 2.6x vs stop-and-wait.
- Modern: GPU Hi-Z/depth-pyramid culling in compute with two-pass (previous-frame visible, then re-test) occlusion culling; conditional rendering / mesh shaders.

## Adaptive subdivision-surface tessellation on GPU [GG2-7]
- Treat Catmull-Clark subdivision as a 2x image upscale with filter masks (face/edge/vertex weights, e.g. regular vertex 1/64 [1 6 1; 6 36 6; 1 6 1]); patches stored as 2D arrays with a 1-ring border.
- Adaptive: per-edge flatness test in eye space, error in pixels (e.g. 0.5 px), scaled by z for perspective; reflect z behind the near plane to avoid over-tessellating geometry crossing it.
- Extraordinary vertices (valence != 4) need special subdivision/limit/normal shaders run on tiny quads over the regular result.
- Watertightness: never trust neighbours' float results to match; build indices from one patch's data per shared edge, and fix T-junctions by shifting the junction index (not zero-area triangles, which break alpha blend).
- Displacement: add per-edge max displacement to the flatness error so detail gets geometry; shade with normal maps (no popping as tessellation changes).
- Modern: hardware tessellation (hull/domain, Metal/Vulkan tess), or mesh shaders; same screen-space edge-length LOD metric.

## Distance-function displacement mapping [GG2-8]
- Sphere-trace the tangent-space view ray through a 3D distance texture (dist to nearest surface voxel); step = dist, each step stays outside the surface, so no overshoot/gaps at fixed cost (8-16 iterations, 256x256x16 volume typical).
- Better than linear-search relief/parallax: adaptive step, no missed thin features; arbitrary voxel topology possible.
- Normalise ray in distance-map units: dir = normalize(v) * (depth/width, depth/height, 1); scale z by 1/bumpDepth to tweak depth interactively.
- Filtering pitfall: displaced UVs are discontinuous so hardware derivatives pick wrong mips; use the base UV's ddx/ddy (tex2Dgrad) for colour/normal and no mipmaps (linear only) for the distance map.
- Precompute distance field with a Danielsson O(n) sweep; assumes locally planar surface, so large displacements/silhouettes are not handled.
- Modern: same as cone-step / SDF-based parallax; use SampleGrad and store 8-bit distance 3D texture.

## GPU procedural terrain (marching cubes, 3D density) [GG3-1]
- Define terrain as density(ws) (>0 solid); ground plane plus ~9 octaves of 3D noise (each octave ~2x frequency with non-integer ratios 4.03/1.96/1.01, 0.5x amplitude); rotate lowest octaves, reuse 3-4 noise volumes, do manual full-float trilinear for lowest octaves.
- Shape control: domain-warp ws by low-freq noise (caves/overhangs); hard floor via saturate((y0-y)*3)*40; lerp density toward a flat-spot function with radius falloff; hand-painted 2D map driving octave scale/amplitude; sphere planet = radius-|ws|.
- Block = 32^3 voxels, density in 33^3 3D texture (rendered via DrawInstanced + SV_RenderTargetArrayIndex); add ~6-voxel margin for AO/normal rays; pool ~300 vertex buffers, generate near-first, flag empty blocks via stream-out query, draw front-to-back.
- Case = 8 corner sign bits -> LUT (<=5 tris per voxel); vertex on edge by density interpolation; normal = -normalize(central-diff gradient, 6 taps).
- AO: 32 Poisson rays x 16 density taps (+ ~4 long-range taps on a cheaper density function); fuzzy hit = saturate(d*8) short / d*0.5 long; light *= saturate(1-2*ao).
- Speed: method 1 (one GS emitting 15 verts) 6.6 blocks/s; method 2 (list triangles, VS builds verts) 144/s; method 3 (unique verts from edges 0/3/8 + VertexID volume 3Nx N x N R32_UINT for index gen) 260/s. Keep GS output small.
- Texturing: triplanar with weights = max((|n|-0.2)*7,0) normalised to sum 1, per-axis swizzled tangent bases; altitude 2D lookup with low-freq noise; LOD = bigger blocks (same 32^3, 2x/4x world size) drawn far-to-near, alpha-fade transition with negative density bias on the low LOD to avoid z-fighting.
- Collisions/lighting of foreign objects: include density function in shaders; find hit by interpolating zero crossing or bisection, normal via gradient.
- Modern: compute shaders + indirect dispatch/SSBO append buffers replace GS stream-out; transvoxel/dual contouring for LOD seams; SDF-based AO.

## Instanced animated crowds [GG3-2]
- Bake bone matrices for every frame of every animation into one texture (3 rows/matrix + pad, width power of two to use bit ops); VS fetches per instance (animation base + frame offset); skip fetches for zero weights.
- Per-instance data (world 3x4, colour, anim index, frame) in a constant buffer indexed by SV_InstanceID (faster than per-instance vertex stream: better vertex cache use); batch per cbuffer limit (4096 float4 / 5 = 819 instances/draw).
- Variation: split character into pieces (heads, armour, weapons) each instanced separately; tint via colour-map alpha mask lerp(white, instanceColor).
- CPU LOD per instance by distance into LOD lists (mesh pieces); far LODs drop normal map/lighting and reduce geometric aliasing.
- Result: 9,547 characters at 34 fps with 160 draws vs 59,726 un-instanced; fill-limited at high count.
- Modern: structured buffers/SSBO, indirect draws with GPU culling and LOD selection; vertex animation textures / compute skinning.

## Blend shapes (morph targets) with stream-out and buffers [GG3-3]
- Blend shape = per-vertex delta (pos, normal, tangent) from neutral; final = neutral + sum(w_i * delta_i); only store attributes that change.
- Stream-out method: up to 4 active shapes per pass (attribute limit), ping-pong between two stream-out buffers, no CPU readback; cost grows with number of passes.
- Buffer method: all shapes in one immutable buffer (pos/normal/tangent triplets), per-frame dynamic buffers of active shape indices + weights + count; VS loops with Load(offset + 3*vertexID + k), single draw; 1.34x faster at 6 shapes, 2.4x at 50.
- Only evaluate non-zero weights; render unaffected mesh regions without the blend shader; pad mixed-width attributes to float4 in typed buffers.
- Stream-out useful to bake a final customised shape once.
- Modern: compute shader/SSBO morph with sparse deltas (only vertices that move), optionally texture-based deltas for 100+ shapes.

## SpeedTree: silhouettes, leaf shadows, alpha-to-coverage [GG3-4]
- Silhouette clipping: VS computes dot(n_smooth, view) per vertex; GS emits a 4-vertex fin strip where sign changes; PS height-traces the trunk height map along the fin (more steps, clamp footprint); fade fin width to zero with distance (<10 visible typical).
- Silhouette AA: carry a fin-edge W, use ddx/ddy of it + minimum-miss distance, fade alpha to 0 within ~1.5 px, resolve with alpha-to-coverage.
- Leaf self-shadow: in shadow pass, translate leaf cards toward the light; when sampling, offset shadow-lookup position along view dir by a per-leaf amount stored in a texture (avoids streaks on planar cards).
- Cascaded shadows with staggered updates: near every frame (everything), mid every 2nd (no fronds), far every 4th (leaves only); sample and blend cascades in PS.
- Leaf lighting: back-lit translucency = lerp(color, (g*0.9, g, g*0.2), view-vs-light factor), reduce specular on back side and with distance (anti-shimmer); low specular power, two-plane split.
- Alpha-to-coverage for foliage cutouts: order independent, kills scintillation; do not combine naively with dither "fizzle" LOD (offset the two LOD fade curves; trunks go transparent otherwise).
- Modern: A2C plus TAA/dithered-noise LOD; cascaded/virtual shadow maps; two-sided foliage BRDF.

## Generic adaptive mesh refinement (GAMeR) [GG3-5]
- Replace each coarse triangle by a pre-tessellated pattern (ARP) stored once as index buffers over one barycentric vertex buffer; vertex program lerps coarse positions/normals by barycentrics and displaces along normal, single pass, no topology data.
- ARP pool indexed by per-edge depths [i][j][k]; edge depth = mean of the two vertex depth tags, so neighbours match, crack-free.
- Depth tag per vertex from CPU: distance, curvature, importance; sort/batch triangles by (i,j,k) to cut index-buffer binds.
- Displacement from height maps (vertex texture fetch), procedural functions, Bezier/PN triangles; up to 1024x1024 per coarse triangle; 98-triangle terrain to 6.4 M tris at 44 fps (8800 GTX).
- Bottleneck is coarse-attribute upload when refinement is shallow, vertex throughput when deep.
- Modern: hardware tessellation/mesh shaders with edge tessellation factors (same per-edge max/mean rule for watertightness).

## Procedural tree wind [GG3-6]
- Stochastic, stateless: sum of sines/noise per branch, no previous-frame data, so it parallelises and works with instancing; hierarchy only 2-3 levels (trunk, branches).
- Trunk: parallel-to-wind noise (high amplitude), perpendicular and twist noise (much lower); mass/stiffness set via amplitude and frequency, based on m*a + c*v + k*x = f; turbulence gives spring-back overshoot.
- Branches: three cases by facing vs wind: windward (pressed to trunk, low sway), leeward (large flapping), perpendicular (bending + twist); final = weighted sum, via amplitude modifiers.
- Per-branch random phase shifts break synchrony; modulate suppression by trunk motion for inertia; stiffness ~ E*b*t^3/l^3 for per-branch amplitude.
- Per-vertex list of ancestor branches; rotations as quaternions concatenated, converted to a matrix for transforming; blend 2 bones (own + parent) to hide rigid segments.
- Simulation LOD (trunk only far, branches near) together with geometric LOD; DX10 stream-out stores per-branch transforms once instead of per vertex (about 1.7x faster).
- Wind field as 2D texture/vector grid, can come from GPU fluid sim without readback.
- Modern: compute pass per branch writing a transform buffer; vertex animation by vertex colours (bend/phase) as in game foliage shaders.

## Point-based metaballs / SPH surfaces [GG3-7]
- Visualise implicit surface by surface particles constrained to the isosurface of density F = sum s*(h^2-r^2)^3 kernel; velocity constraint (Witkin-Heckbert) keeps them tangent as atoms move; exploits temporal coherence unlike marching cubes.
- Evaluate F and gradient in fragment shader using a CPU-built inverted spatial hash (each atom inserted into every cell its radius touches, so one query per particle); cell size ~1/3-1/5 atom diameter, many buckets to limit collisions; hash with 23-bit float-safe primes.
- Uniform coverage: repulsion via SPH kernel; neighbour search without sorting: pass 1 splat particle positions into a float render target, pass 2 draw a quad per particle with additive blend accumulating repulsion from texels in range.
- Global dispersion: each particle samples a random partner each t seconds and jumps to its low-density neighbourhood if density difference > threshold T; initialise on spheres around atoms.
- Rendering: depth pass keeps only frontmost quads (offset by atom radius), alpha-accumulation pass for normalised blending, per-fragment normal perturbation from density curvature.
- Cost: particle velocity (hash lookups) and repulsion query size dominate; 16k particles on a 6800.
- Modern: compute shaders with grid/sort neighbour lists, screen-space fluid rendering (depth smoothing) or SDF/marching cubes on GPU.

