# Simulation, volumes & numerical algorithms

Rules from GPU Gems; tags → [index.md](index.md). "Modern:" bullets are later additions, not from the book.

## GPGPU toolkit: map / reduce / sort / search [GG1-37]
- Think stream processing: a kernel runs per element with no cross-element writes; map = one full-screen pass over a data texture (particles, cloth). Work must be independent and parallel.
- Reduce (min/max/sum, e.g. tone-map max luminance): each pass halves both dimensions (4 texels -> 1); log2(n) passes, 10 for 1024^2. Stop early and read back a small tile if the CPU finishes faster; fetch more than 4 texels/pass to cut pass count.
- Bitonic sort: log n (log n + 1)/2 passes (210 for 1M elements, too slow per frame; 4096 items ~20 ms on 2003 HW). Use it for small sets only, or the optimised GG2-46 form.
- Binary search: single pass, an unrolled loop of log n + 1 dependent fetches, plus a final correction compare. Used on a sorted list to find each grid cell's start index, so a uniform grid for particle collisions costs only a sort plus one search pass (n^2 -> constant neighbours per cell).
- Pitfalls: readback to CPU stalls the pipeline, so keep results on GPU; limited outputs per pass restricts algorithms; non power-of-two sizes complicate reductions.
- Modern: compute shaders with shared memory, atomics, parallel prefix sums and radix sort (e.g. cell-count + scan + scatter grids) replace multipass RTT; indirect dispatch avoids readback.

## Stable-fluids simulation on the GPU [GG1-38]
- Step per frame: advect -> viscous diffuse -> add forces -> project (Helmholtz-Hodge: solve Poisson for p, subtract grad p). The projection makes velocity divergence-free (incompressible).
- Advect implicitly (semi-Lagrangian): `pos = coords - dt*rdx*u(coords); xNew = bilerp(x, pos)`. Unconditionally stable for any dt; explicit forward advection is unstable and cannot scatter on GPU. Clamp-to-edge for back-traces outside the grid. Implicit diffusion and projection are also unconditionally stable. Bilerp manually if the float format lacks filtering (legacy: now free on fp16/fp32 textures).
- One Jacobi kernel solves both Poisson-type equations: `x_new = (xL+xR+xB+xT + alpha*b) * rBeta`. Diffusion: alpha=dx^2/(nu*dt), rBeta=1/(4+alpha), b=x=velocity. Pressure: alpha=-dx^2, rBeta=0.25, b=div(w), x=p initialised to 0.
- Iterations: 20-50 for diffusion; 40-80 for pressure; never below 20 (visible error), more gives finer vortices. Ping-pong two textures (no read/write of the same target).
- Boundaries: reserve a 1-texel border and write it with a kernel that samples the neighbouring interior cell: no-slip velocity = -scale * interior neighbour (value = -u_inner, as the wall sits between cells); pure Neumann pressure = copy interior neighbour. Draw the interior as a quad inset by 1 texel and the border as 4 lines.
- Extras: dye/smoke density advected by u (plus source splats); buoyancy `F = (-kappa*d + sigma*(T-T0)) * up`; vorticity confinement: `omega=curl u; N=normalize(grad|omega|); f = eps*dx*(N x omega)` restores swirl lost to numerical dissipation. Staggered (MAC) grid is more accurate than cell-centred.
- Limits: arbitrary or moving obstacles need per-cell boundary logic; free surfaces need level-set/surface tracking.
- Modern: 3D grids in compute shaders, MacCormack/BFECC advection (less blur), multigrid or PCG pressure solves, RGBA16F textures, vorticity confinement kept.

## Texture-based volume rendering [GG1-39]
- Proxy geometry: view-aligned slice polygons from the plane-vs-bounding-box intersection (up to 6 vertices, sort by angle about centroid, fan-triangulate), using one 3D texture. 2D slice stacks need 3x memory and show artifacts when the axis switches (legacy).
- Composite with blending: Over (src=1, dst=1-srcA, back-to-front) or Under (src=1-dstA, dst=1, front-to-back, allows early termination); store premultiplied (opacity-weighted) colour in the transfer function.
- Transfer function: 1D LUT on value; 2D (value, gradient magnitude) highlights boundaries. Pre-integrated classification reduces slice-rate artifacts. Opacity correction when sample spacing changes: `A' = 1 - (1-A)^(s/s0)`.
- Lighting: central-difference gradients as normals (pack value + normalised gradient in one RGBA texture); Blinn-Phong with strength weighted by gradient magnitude since the gradient is undefined in homogeneous regions.
- Volumetric shadows and scattering via half-angle slicing: slice axis halfway between view and light; render each slice into the eye buffer (sampling the light buffer), then into the light buffer (accumulating attenuation). Keep sample distance constant: d_slice = d_view * cos(half angle). Translucency: per-channel indirect attenuation plus a blurred light buffer (perturbed taps).
- Detail: add procedural noise (small blurred RGBA noise volume at several scales) either to optical properties or to the lookup coordinates (perturbation) so coarse volumes look detailed (clouds, smoke).
- Perf: fill-rate bound; transparent slices get no early-Z. Draw only needed fragments (tight proxy, skip empty regions, smaller viewport, fewer slices); avoid dependent reads; trilinear = 8 fetches.
- Modern: single-pass raymarching in the fragment/compute shader with early ray termination, empty-space skipping (brick/min-max grids), jittered start offsets (blue noise) to hide banding, blue-noise + temporal accumulation.

## Volume rendering of 3D ultrasound (non-Cartesian grids) [GG1-40]
- Ultrasound data is acquired on a diverging (pyramidal/spherical) grid; avoid a CPU Cartesian rescan by rendering cut-planes and warping the texture lookup instead.
- Pyramidal grid: scale s,t linearly with depth r: `(s',t') = (s,t) * f(r)`; do the nonlinear divide per fragment via a projective 3D lookup (`tex3Dproj`) with the r coordinate pre-multiplied so r itself is not scaled. Interpolating the divided coordinate in the vertex stage is wrong (nonlinear).
- Colour map is an opacity-weighted 1D LUT keyed on the sample; a non-premultiplied LUT and multiplying in-shader reduces quantisation at one extra instruction.
- Fill-rate bound: use the fewest fragment instructions (e.g. low-precision math where acceptable); clip planes in the vertex stage to the pyramid; 4D (time) data = a sequence of 3D textures swapped per frame; preintegration reduces moire.
- Modern: a 3D texture lookup with coordinate warp in a raymarch loop; exploit R8/R16 formats and compute for scan conversion.

## Real-time stereograms [GG1-41]
- Single-image stereogram (SIS) from a depth map plus tile pattern: split into N vertical strips (N+1 result strips); draw strip 0 with the tile, then each next strip samples the previous strip, shifted horizontally by the pixel depth: depth 0 copies the same pixel position, larger depth*factor shifts the lookup along the scanline.
- Every drawn strip must be copied back (glCopyTexSubImage) before the next, because it references the previous strip; this serial dependency costs N passes (legacy: use render-target ping-pong or one loop in a compute pass).
- Animated SIS: render a 3D scene, use its depth buffer as the depth map each frame. Params: strip count, depth factor [0,1], invert depth (switch cross-eyed vs parallel viewing). Enable texture filtering for smooth depth, or visible depth stairs appear.
- Transferable lesson: image-space effects that reference earlier output need an explicit dependency order (one pass/strip), not a single parallel pass.

## Vertex-shader deformers with correct normals [GG1-42]
- A deformer = deterministic per-vertex function f(x,y,z) with control uniforms, no neighbour dependence (wave, bend, twist, lattice). Evaluate in object/world/eye space depending on the desired space; run before the view transform.
- Normals cannot use inverse-transpose of one matrix: use the Jacobian J of f at the vertex. Preferred: transform tangent t and binormal b = n x t by J and `n' = normalize(cross(Jt, Jb))` (avoids inverting a 3x3 in the shader). Alternative: normalize(inverse-transpose(J) * n).
- Derive t if missing: take cross(n,(0,0,1)) and cross(n,(0,1,0)), pick the longer. This tangent field is discontinuous so it is not suitable for bump mapping.
- Alternative without analytic derivatives: deform the vertex plus two nearby points (offset along tangent and binormal by epsilon), cross the differences (finite differences, 3x the deform cost).
- Pitfalls: faceted meshes break the smooth-surface assumption; J must be nonsingular; the function must be differentiable (prefer analytic derivatives). Always renormalise.
- Modern: same idea in vertex/mesh/compute shaders; skinning/morph blending deformers use the same Jacobian trick or recompute normals in a compute pass.

## All-pairs shortest paths (Floyd-Warshall) on GPU [GG2-43]
- Floyd-Warshall maps to one n x n render per k: each fragment (i,j) reads d[i][k], d[k][j], d[i][j] and writes min(d_ij, d_ik + d_kj): one read-many, write-one-fixed-location pattern. n passes total, O(n^3) work.
- Ping-pong two buffers since iteration k feeds k+1 (cannot read and write the same texture); use 32-bit float for exactness.
- Vectorise: pack four consecutive columns into RGBA (T[i,j] = D[i,4j..4j+3]); render n x n/4; needs the k-th element replicated across channels, avoided with four specialised shaders (one per k mod 4) rather than branching.
- Store lower and upper bounds in separate textures (not triangles of one) to keep fetch count minimal. Reported >8x over CPU; the max problem size was bounded by the 4096^2 buffer limit.
- Modern: tiled blocked Floyd-Warshall in compute shaders with shared memory; only row k and column k are needed per iteration.

## GPU linear algebra and implicit PDE solvers [GG2-44]
- Layout: vectors as 2D textures (1D is size-limited), RGBA-packed 4 elems/texel; dense matrix = stack of column vectors; banded matrix = stack of diagonal vectors (zero-padded); random sparse = vertex stream (one point per non-zero, column in position, row in texcoord, accumulated by additive blending).
- Vector-vector ops: render a quad with two input textures. Reductions (dot, sum, norm): log n passes of 2x2 or larger tile reduction. Scalars live in 1x1 textures so they can feed shaders without CPU readback (CG needs several per iteration).
- Banded mat-vec = sum over diagonals of (diagonal * shifted b), one pass per diagonal; dense skips the shift.
- Conjugate gradient is built from these ops and keeps all state on the GPU. Wave equation: explicit is only conditionally stable; Crank-Nicolson (average of current and next step) is unconditionally stable and needs a CG solve per step, permitting larger dt.
- Modern: compute shaders, SpMV in CSR/ELL formats, preconditioned CG or multigrid, async compute; avoid per-iteration CPU sync (batch dot products, read back only for convergence checks occasionally).

## Option pricing on GPU: Black-Scholes and binomial lattice [GG2-45]
- Black-Scholes is embarrassingly parallel: arrays of inputs (X, S, T, v) in same-texel positions, one fragment prices one option. CND(x) approximated by a polynomial: precompute powers of K into a float4 and use `dot()` with constants rather than Horner (uses 4-wide hardware).
- High arithmetic intensity, so bus transfer is the bound (PCIe 4 GB/s ~ 250M options/s with 4 varying inputs); keep downstream computation on GPU.
- Binomial lattice (American options): u=exp(sigma*sqrt(dt)), d=1/u, risk-neutral p_u = (e^{r dt} - d)/(u - d); backward induction `V[i] = exp(-r dt)*(p_u*V[i+1] + (1-p_u)*V[i])`, with early-exercise `max(V, X-S)` for American.
- Parallelise one tree column per pass (a thread per node), and price ~1000 independent options simultaneously to saturate the GPU; ping-pong between passes since each step depends on the last.
- Modern: compute shaders with shared-memory tiled induction doing many time steps per dispatch; Monte Carlo with counter-based RNG.

## Improved GPU sorting: odd-even merge and bitonic [GG2-46]
- Prefer data-independent sorting networks (fixed compare pattern, no data-dependent worst cases); bitonic merge sort: O(log^2 n) passes, odd-even merge sort: fewer comparisons and sorts "while drawing" (each pass converges toward sorted order), good for nearly sorted data such as per-frame particle depth sorting spread over frames.
- Cut fragment-shader work: compute compare distance, direction flag and partner address in the vertex stage/rasteriser by drawing one quad per run of items treated alike, interpolating partner offset and a +/-1 flag; fragment does `key_a*flag < key_b*flag` style select with no integer math.
- Pack two key/index pairs per RGBA texel: the last pass of each stage compares neighbours inside one fragment (saves a fetch) and halves row width; the first pass is fused into the key-computation shader; passes 0 and 1 of each stage are fused for rows.
- Odd-even merge cannot pack the same way (last pass merges odd/even), so it needs about log n more passes; bitonic is the faster full sort.
- Sort key/index pairs, then reorder payload with one indexed gather. 2D fields: rows then columns. Record per-pass quads in display lists (modern: precomputed dispatch parameters).
- Modern: compute-shader bitonic sort in groupshared memory with global merge passes, or GPU radix sort (onesweep / scan-based) for large arrays; keeps data on GPU for particle depth sort and spatial hashing.

## Lattice Boltzmann flow with complex boundaries [GG2-47]
- LBM: D3Q19 lattice (19 distributions f_qi per node); per step: derive density/velocity from f, compute equilibrium, collide, then stream (each f_qi moves along e_qi to its neighbour). Fits stencil/gather hardware; cheap handling of moving/deformable boundaries.
- Layout: group distributions by direction and pack 4 per RGBA texel so the ones used in the same equation share a texel (fewer fetches, better cache use). Keep f(i,j,k) and f(-i,j,k) pairs in the same texture so outflow/mirror copies read one texture.
- Streaming is a gather: fetch at (node - e_qi). Tile 3D slices into one large 2D "flat volume" (fewer texture switches, needed for advection). Do the volume-to-flat coordinate conversion per vertex of the slice quad, not per fragment per channel.
- Periodic/outflow boundaries: stream everywhere without the special case, then redraw 1-texel-wide strips on the boundary with the modulo/copy shader. Never put the modulo or branch in the full-lattice shader.
- Voxelise arbitrary moving meshes on the GPU via depth peeling instead of one pass per slice: peel layers (~D passes max), turn each layer into a point list (vertex array), and scatter them into the flat volume as 1-pixel points. Carry position, wall velocity and plane equation (A,B,C,D) as attributes.
- Curved-wall bounce-back (Mei et al.): per direction test flag1 = pos.xyz1 . ABCD and flag2 = ABC . e_qi to know whether the link crosses the wall. Update only the channels on boundary links; copy the old value for the other channels.
- Advect visualisation particles by sampling the flat-volume velocity texture; keep positions on the GPU and copy to a vertex buffer (no CPU round trip). Reported 8-15x over CPU at the time.
- Modern: LBM and the particle scatter are natural compute shaders with SSBOs/3D textures. Separate arrays per direction (SoA) or ping-pong buffers replace the RGBA packing, and voxelisation uses conservative rasterisation or atomics.

## FFT on the GPU for image reconstruction [GG2-48]
- Treat the FFT as log2(N) passes of Cooley-Tukey decimation-in-time butterflies. Merge the bit-reversal scramble with stage 1 (twiddle is 1 there). The 2D FFT is a row pass then a column pass. Sizes must be powers of two.
- Butterfly out = a + w*b with w = exp(-2*pi*i*k/N). Option 1: fetch scramble indices and weights from per-stage 1D lookup textures (fragment-bound). Option 2: draw quads covering contiguous blocks that share indices/weights, pass them as interpolated attributes, and compute w with sincos in the shader (no lookups, but a quad count of up to N at early stages).
- Balance load: use lookups for early stages (many tiny blocks) and block quads for late stages. Auto-tune the switch stage by timing every split point.
- Use 32-bit float for FFT data: 16-bit is not numerically stable for MRI/ultrasound. 16-bit is acceptable for the lookup/twiddle tables only.
- Process several independent transforms per pass (e.g. 2 complex arrays through 4 MRTs) to amortise setup and index/weight fetches.
- MRI maps directly to the FFT: the signal is sampled on a path through Fourier space (k-space), and image = inverse 2D FFT. Ultrasound PPI beamforming is recast as FFT-based (frequency-domain) reconstruction, which is far more GPU-friendly than time-domain delay-and-sum.
- Modern: use cuFFT/VkFFT/clFFT or a shared-memory compute FFT (radix-4/8, multi-stage per dispatch). Do not ping-pong a full-screen pass per stage.

## Rigid bodies as particle sets on the GPU [GG3-29]
- Represent each rigid body as equal-radius spheres (voxelise the mesh with depth peeling: a voxel is inside if its depth lies between an odd/even pair of peeled layers). Collision then reduces to particle-particle distance (d < diameter), with no broad/narrow split. Particle resolution is the accuracy/cost knob.
- Body state: position, linear momentum P, angular momentum L, orientation quaternion (not a matrix: matrices drift into non-rotations). Per step: v = P/M, w = I(t)^-1 L with I^-1 = R I0^-1 R^T, q += 0.5*dt*[0,w]*q, then renormalise.
- Five passes per step: (1) particle pos/vel from body state (x_i = X + R*r_i0, v_i = V + W x r_i), (2) build uniform grid, (3) collide, (4) sum forces/torques per body, (5) integrate position and quaternion.
- Contact: DEM spring-dashpot-shear: f = k*(d - |r_ij|)*r_ij/|r_ij| + eta*v_ij + k_t*v_ij,tangential. Force/torque are sums over the body's particles (torque = sum r_i x f_i).
- Grid: cell size = particle diameter, so at most 4 particles per cell (no interpenetration thanks to the repulsion), stored in RGBA. Query = own cell plus 26 neighbours. Scatter by drawing points with depth + stencil (4 passes, depth-sorted) so each pass writes one channel (legacy: no atomics/scatter then).
- Rendering reads body position/quaternion from a texture in the vertex shader. Perf (8800 GTX): 65k particles at about 150 iterations/s.
- Pitfall: a uniform grid wastes memory for sparse, large domains.
- Modern: compute shader with atomic counters or a counting sort (see GG3-32) for the grid, and a persistent SSBO for bodies. The same code supports granular media and fluid/rigid coupling.

## Real-time 3D fluids (smoke, fire, water) [GG3-30]
- Stable Fluids on 3D textures, as split steps: advect, external forces (buoyancy, injected splats), pressure projection (Jacobi on del^2 p = div u), then subtract grad p. Render one quad per slice into a 3D texture (D3D10: SV_RenderTargetArrayIndex from the geometry shader, or instancing for one draw).
- Use MacCormack advection (forward semi-Lagrangian, backward, then phi = phi_fwd + 0.5*(phi_n - phi_hat)) and clamp the result to the min/max of the 8 neighbouring texels around the backtraced point (sample at texel centres, point filtering). It is sharper than a plain semi-Lagrangian step and is cheaper than raising grid resolution. Plain semi-Lagrangian is unconditionally stable but smooths detail.
- Smoke: advect density and temperature, buoyancy f = (-kappa*density + sigma*(T - T0)) * up. Fire: also advect a reaction coordinate that is decremented by a constant per step; map it to colour with an artist 1D ramp. Water: level set phi (signed distance), advect it, reinitialise periodically, and zero the pressure and forces outside the liquid.
- Obstacles: voxelise into an inside/outside texture (stencil toggle per slice, like shadow volumes; needs watertight meshes) and an obstacle-velocity texture (geometry shader slices triangles into thickened segments, with per-vertex velocity = (p_n - p_{n-1})/dt). Free-slip: when a neighbour is solid, use the centre pressure for it and the obstacle velocity for the velocity sample. Reapply the boundary velocity after projection and never advect into solid cells.
- Perf/storage: 16-bit float storage is about 2x faster than 32-bit, with little visible loss (keep the maths in 32-bit). Keep separate textures for data read many times (e.g. the solid mask in the pressure loop) rather than packing it with others. Share temporary textures between simulations (about 41 B per cell total). Voxelise low-LOD obstacle meshes; use stream-out to cache skinned vertices.
- Iteration count: about 20 Jacobi iterations are fine for smoke/fire. Liquids lose or gain volume if under-converged. Pull phi toward a known equilibrium level set with damping beta (a hack, and it fails when equilibrium is unknown).
- Rendering: ray-march in a pixel shader with entry point, direction and length precomputed into a RayData texture (draw back faces and front faces). Step = half a voxel. Clip ray length by scene depth. Where the front face is occluded, output a negative value so no rays are cast. Mark pixels where the near plane clips the front faces (negative G channel) so rays start at the camera.
- Banding: add one extra weighted sample (weight d/sampleWidth), jitter the start, or use pre-integration. Low-res off-screen marching: run an edge detector on RayData/depth and re-render only edge pixels at full res (see GG3-23 high-speed particles). Liquid: march to the first phi = 0, shade with grad(phi), and fake refraction by offsetting the background lookup by the view-projected normal times a scale.

## All-pairs N-body kernel [GG3-31]
- Softened gravity: a_i = G * sum_j m_j * r_ij / (|r_ij|^2 + eps^2)^(3/2). The eps^2 term bounds the force and removes the j != i test. About 20 flops per interaction (rsqrt-based: s = m_j * invsqrt(d2)^3). Integrate with leapfrog-Verlet.
- Tile the N x N interaction grid: p threads per block, one body per thread. Each step loads p body positions (float4 with mass in w) into shared memory, syncs, loops p interactions (all threads read the same shared address = broadcast, no bank conflicts), syncs again, next tile. This gives O(N^2/p) global traffic.
- Store float4 (not float3) for coalesced access and keep local accumulators as float3. Unroll the inner loop (4 to 8 interactions: 4x unroll took it from about 163 to 200+ GFLOPs on a G80), and use rsqrt.
- Tile size p is a trade-off: the grid needs N/p >= SM count to fill the GPU, and smaller blocks allow several resident blocks to hide latency.
- Small N (< 4096) lacks parallelism: split each body's row across 2 or more threads and reduce through shared memory (44% win at N=1024).
- All-pairs is the near-field kernel of hierarchical methods (Barnes-Hut, FMM): a faster kernel lets you use larger leaf cells.
- Modern: same tiling in compute shaders (groupshared) or CUDA with warp shuffles. Use fast-math rsqrt, FP32 FMA throughput, and persistent kernels.

## Broad-phase collision via spatial subdivision and radix sort [GG3-32]
- Grid cell size >= largest bounding volume (scale the bounding sphere by sqrt(2), cell >= 1.5x that). Each object has one home (H) cell (hash of centroid) and up to 2^d - 1 phantom (P) cells it overlaps (d = dimensions). Test pairs only inside cells where at least one is an H occupant.
- Build arrays: cell ID array (H first, then P) and a matching object ID array (id + control bits: d bits for the home cell type, 2^d bits for the touched cell types). Invalid slots are 0xffffffff. A thread block owns objects strided by B*T.
- Sort by cell ID with a stable LSD radix sort (e.g. L = 8 bits, 4 passes for 32-bit keys). Each pass: (1) per-thread/block histogram of 2^L radix counters, (2) prefix sum across blocks (needs a global-memory step between kernels), (3) scatter in order (serialise within a half-warp to keep stability). Uncoalesced scatter costs about 50% but few passes make up for it.
- Scan the sorted array for cell-ID transitions to build a collision-cell list (start, H count, P count) with two passes (count, prefix sum, fill). Process cells with at most one thread each, so you need thousands of occupied cells for full utilisation.
- Race avoidance: each object can sit in up to 2^d cells, so process cells in 2^d passes by cell parity (type) so no two simultaneously processed cells share an object (Gauss-Seidel). Jacobi-style physics can do one pass but must keep 2^d impulse outputs per object. For read-only tests a single pass suffices.
- Duplicate-test elimination: skip a pair in pass T if one object's home-cell type T' < T is among the cell types common to both (AND of the control bits).
- Perf (8800 GTX): 30,720 objects, 450M candidate pairs pruned to about 203k at 79 fps (about 26x CPU). Sort and cell traversal dominate.
- Pitfall: a size mismatch (planet plus asteroids) breaks the uniform grid; use hierarchical grids. Modern: use a compute radix sort (onesweesort/CUB), atomics, or a count-sort grid. Sort-and-sweep stays a valid alternative.

## LCP solver for convex distance (Lemke) on the GPU [GG3-33]
- Physics pipeline: broad phase (cheap bounds, pair list), narrow phase (convex shapes; non-convex use hulls), resolution (contact forces, then integrate). Discrete (coherence-based) methods are more GPU-friendly than continuous collision detection. A penalty spring allows interpenetration; constraint-based contact solves for exact cancelling forces.
- Convex distance as a QP: minimise |P0 - P1|^2 subject to P0 and P1 each satisfying their half-space inequalities (Ax <= b). Write the KKT conditions as an LCP: w = Mz + q, w,z >= 0, w^T z = 0 (M = [[2S, A^T], [-A, 0]]). S is PSD, so a solution exists or the problem is unsolvable. Overlap is just an LP feasibility test; distance needs the QP.
- Lemke complementary pivoting: add artificial z0, pivot while keeping almost-complementary (z_i w_i = 0 except one index) until z0 leaves the basis. Terminates in finite steps for PSD or positive matrices.
- Mapping: one block per collision pair, one thread per equation (matrix row). The pivot column and ratios go in shared memory, with a barrier between pivot selection (minimum ratio test), the row update, and the termination check (is z0 non-basic?). The whole loop runs inside one kernel (no host readback). Output a compacted list of the two closest points (P0, P1), not the full z.
- Fixed equation count per shape class (e.g. 2d + faces0 + faces1) lets the whole pair list run as one uniform grid. Pad variable shapes to the same class.
- Rebuild M per step in world space (the plane inequalities move with the bodies). Setup cost is comparable to solving, so measure both.
- Modern: GJK/EPA or SAT are the usual convex narrow-phase choices; LCP/Lemke is slow with branchy pivots. Use PGS/TGS solvers (batched, graph-coloured) for resolution.

## Signed distance fields via tetrahedra scan conversion [GG3-34]
- Signed distance = closest distance to the mesh (negative inside), sampled on a grid within a narrow band (about 30-50 voxels, ~10% of the mesh extent; 3-5 voxels hides errors but is too small to be useful).
- Leaks come from: the plane test (a face's plane gives the wrong sign inside neighbouring Voronoi regions), uneven bounding shells on thin parts, and folded/flipped triangles. Fix the first two by computing the sign from angle-weighted pseudonormals of the closest feature (face, edge or vertex). Folds need a second pass.
- Shell: per triangle, fit an OBB (longest edge e and height h, enlarged by the band, extruded +/- along the normal) and split it into 5 tetrahedra. It is dumb but guarantees Voronoi coverage, works on any degenerate mesh, and is O(n).
- Scan: sweep z-slices and slice each tetrahedron into a triangle or quad by sorting its 4 vertices by z. Only 3 topological cases exist (plane below p1, between p1 and p2, above p2). Render the cross sections and compute distance per fragment with the face's local frame (r, s, t).
- Fragment shader: reduce to half-plane r >= 0 by mirroring. Case analysis picks the face, edge or vertex region. Output the signed distance to colour, |dist|/band to depth, and let the depth test (less) keep the minimum |distance| per voxel across overlapping tetrahedra. Read back each slice.
- Perf (2006 hardware): about 6x over the equivalent CPU code, linear in mesh size. Weak spots were CPU mesh topology lookups, not the GPU part.
- Modern: use a compute shader with a 3D texture, a BVH or closest-point-on-triangle with generalised winding numbers for the sign, or jump flooding for a voxel-seeded SDF. Pseudonormal signs remain the robust choice for watertight meshes.

## Fast pattern matching as a GPU filter [GG3-35]
- Use the GPU as a high-speed pre-filter and finish on the CPU: a data-parallel stage with regular input/output (a hit-or-miss test) handles 99+% of the bytes, and the CPU verifies the rare candidates.
- Filter table: take 2 consecutive bytes from each signature as a 16-bit key into a 64k-entry table (one signature per entry) that stores the 4 bytes preceding the key. Thread i reads a 2-byte window, indexes the table and compares the 4-byte tag; on a match, write the 2-byte signature ID (output buffer is 2x the input).
- Threads are oblivious to object boundaries; the CPU maps hits back to files/packets. Fill the data buffer with many objects at once.
- Pipeline several buffers (rotate) so CPU verification overlaps GPU scanning and transfer.
- Perf (7800 GTX, 8 MB): 27x with no tag matches, falling to about 11x at high match rates. Cost comes from result readback and the number of CPU verifications. Mitigate by treating 512-byte segments as suspect once hits pass a threshold (skip per-match verification) and by compacting the result list.
- Pitfall: false positives from short keys, so make the key discriminating enough. Modern: use compute shaders/CUDA with stream compaction and a DFA (Aho-Corasick) in shared memory.

