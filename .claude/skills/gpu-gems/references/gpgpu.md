# GPU computing

Rules from GPU Gems; tags → [index.md](index.md). "Modern:" bullets are later additions, not from the book.

## Streaming architecture and trends [GG2-29]
- Compute scales ~71%/yr, DRAM bandwidth ~25%/yr, latency ~5%/yr: ALU is cheap, communication is expensive. Budget by arithmetic intensity (ops per word moved), not by op count.
- Throughput processors hide latency with massive threads in flight, not big caches; caches mainly save bandwidth. Keep data on-chip between passes, compress off-chip traffic.
- Stream model: kernels over long streams of independent elements, no cross-element dependency inside a kernel. Chain kernels so intermediates stay local; this is how the graphics pipeline maps (vertex, assembly, raster, fragment, ROP).
- Parallelism levels to exploit: task (pipeline stages), data (elements), instruction (vector ALU). Fixed-function stages (raster, ROP, z-cull) beat programmable ones in perf/area; use them instead of emulating in shaders.
- Power is the limit: performance per watt, so avoid wasted work (overdraw, redundant fetches).
- Modern: the same ideas now appear as occupancy, shared memory/LDS tiling, and roofline analysis in compute shaders.

## GeForce 6 architecture: what still transfers [GG2-30]
- Early-Z/z-cull rejects fragments before shading at 64 px/clk, but only if the shader doesn't write depth/discard-dependent depth. Depth pre-pass (or front-to-back sort) then shade; coarse-tile granularity means locality matters.
- Shade in 2x2 quads (derivatives for LOD): small/thin triangles waste quad lanes. SIMD batches of hundreds of fragments: divergent branches run both sides.
- Register pressure governs latency hiding: fewer live temps = more fragments in flight (legacy: 4 fp32x4 or 8 fp16x4 regs was the sweet spot). Use half/min16 precision for colors and normals, full precision for positions, addresses, accumulations.
- Dedicated texture unit does bilinear for free: decompose large positive-weight filters into bilinear taps at fractional offsets (fewer fetches); hardware PCF via shadow-compare sampler does 4 compares + bilinear per tap.
- fp16 render targets with blending and filtering enable HDR and accumulation; fp32 (legacy: no blend) needed for GPGPU state. MRT writes up to 4 targets (16 scalars) per pass for deferred G-buffers or simulation state.
- Instancing (stream frequency) cuts draw-call/driver overhead for repeated meshes; vertex texture fetch: issue the fetch early and do independent ALU before using the result.
- Long shaders over full-screen draws can hit the OS watchdog (TDR): split work across draws.
- Modern: unified shader cores; the lessons now read as occupancy, register allocation, and wave divergence.

## Mapping computation to GPU concepts [GG2-31]
- Arithmetic intensity = ops / words transferred; GPU wins when it is high and access is coherent (grids, dense linear algebra, lattice simulation, image/volume processing).
- Concept map: array=texture, kernel=fragment program, feedback=render-to-texture (ping-pong two buffers; never read and write the same one), invoke=draw a full quad, domain=interpolated texcoords, range=quad vertex coords.
- Gather (random read) is native; scatter (random write) is not: the output address is fixed per element. Design kernels as gather.
- Reduction: log2(n) passes, each reading 2x2 (or more) neighbours and combining with +, max, etc., halving size per pass; stop at 1 texel. Readback of the final value stalls the pipeline, so do it sparingly.
- Grid sim example (Gray-Scott): U,V in two channels of one texture, 4-neighbour Laplacian, double-buffered, one kernel per step.
- Float formats: fp16 10-bit mantissa (exact ints to 2048), fp24 (131072), fp32 (16,777,216). No native ints: integer data in floats breaks past these limits.
- Modern: compute shaders with UAVs/SSBOs, atomics, shared-memory reductions (wave ops + one atomic) replace multipass ping-pong; keep ping-pong for stencil sims in fragment form.

## Pitfalls in GPU computing: locality, precision, scatter [GG2-32]
- GPU wins on sequential access; random reads are far slower and pointer chasing is worst. Texture cache is small, read-only, 2D-optimised: no CPU-style blocking tricks, so structure kernels for streaming.
- GPU only beats CPU if arithmetic covers fetch latency (legacy: 7-10 flops per word read). Vector add alone loses once transfer is counted.
- Download/readback over PCIe (~3.2 GB/s then) can dwarf kernel time: amortise by iterating on-device; keep data resident. Use the native pixel format (e.g. BGRA) or the driver converts on the CPU.
- Float addresses: 1D index in fp16 can't hit 3079 (neighbours 3078/3080); fp24 fails past 131072. Check max exact integer for the format or compute addresses in fp32 / integer.
- Scatter fixes in order: (1) convert to gather when connectivity is static (output per-spring force, then per-mass gather pass); (2) address sort: emit (address,data), sort, binary-search per output; (3) draw points whose vertex shader reads the address and positions them (collisions: depth test to pick one, or additive blend to combine; wastes raster, best for few scatters).
- Modern: compute shaders have scatter, atomics, and append buffers; histogram/binning is a direct atomic add. Still sort-then-gather for deterministic or contention-heavy cases.

## Parallel data structures on GPU [GG2-33]
- Memory model: kernel reads = random from textures/constants, writes = one fixed position at kernel end. Vertex/fragment streams can't be indexed; convert to a texture first. Pointer streams = dependent texture reads.
- Always use nearest-filtered 2D textures as the base container. 1D array to 2D: `y=i/W; x=frac(y)*W` (precompute 1/W; frac+floor instead of mod/div). Mind the max texture dim (4096^2 = 16.7M) and float-address precision.
- 3D arrays: native 3D texture (no addressing, trilinear, but few slices per pass), per-slice 2D textures (needs slice known statically), or tiled slices in one 2D texture (single-pass update, random access, manual filtering).
- Stream of structures becomes structure of streams (one texture per member), so one kernel updates all members at the same index; member count is bounded by MRT outputs.
- Sparse static structures: grid of pointers -> list texture -> data texture (indirection levels). Handle irregular lengths by blocking (pad to equal nnz per block) or one-item-per-pass with finished elements masked off.
- Dynamic sparse structures: active tiles held in memory by CPU manager; GPU emits a compact bit-code message per tile (reduce via mipmaps), CPU allocates/frees and rebuilds the tile list. Cost scales with surface area, not bounding volume.
- Perf: minimise levels of dependent reads and keep them cache-coherent; compute addresses at the lowest frequency (CPU uniform > vertex > fragment); specialise constants at compile time (legacy: Cg program specialization; now specialization constants / #define permutations).
- Legacy: pbuffer context switches were costly; use FBO (or multi-surface/viewports) for render-to-texture. Modern: bindless/SSBO buffers, texture arrays and 3D images with compute removes most of this packing.

## Flow-control idioms [GG2-34]
- Branch types: MIMD (vertex), SIMD (fragment: both sides run when a warp diverges), predication (both sides always run). Branch cost = both sides if incoherent, plus overhead (legacy: 4-6 cycles if/else).
- Predication/select for tiny branches (2-4 ops); real branches only when the skipped work outweighs overhead and the condition is spatially coherent (very high or low take probability is cheap).
- Static branch resolution: separate shaders for interior vs boundary cells; draw interior quad and edge lines with different programs instead of testing per fragment.
- Precompute branch results that change rarely (e.g. obstacle offset texture in fluid sim) and reuse across iterations.
- Z-cull as predicate: one pass writes depth 0 for "done/skip" cells (discard the rest), then draw the real quad at z=0.5 with depth test LESS, depth write off; skipped fragments never run the shader. Coarse-granular: needs coherence, otherwise no better than predication. Wins for large programs because no state save/restore is needed; stencil works too.
- Data-dependent loops: run kernel, run a termination test that discards finished elements, wrap in an occlusion query, read the count (async, no pixel readback) and loop on CPU until 0. Same for adaptive subdivision.
- Modern: use indirect dispatch/draw with GPU-written counts instead of query readback; early-out per workgroup/wave; compaction of active elements into a list beats masking.

## GPU shader program optimization [GG2-35]
- Vectorise: write ops on vec4/swizzles, not scalars; `a*b+c` maps to one MAD. Build coordinate sets with one vector add and swizzles (`c.xyxy + vec4(-1,0,1,0)`) instead of per-component construction (swizzles are free, constructing vectors costs moves). Modern scalar GPUs make this less critical; avoid redundant ops anyway.
- Data-level parallelism: pack scalar grids into RGBA (stack quadrants, or 4 adjacent texels) to cut fragments 4x, weighing pack/unpack cost; or replicate shifted copies per channel for separable convolution.
- Computational frequency: hoist invariants to CPU uniforms (pass `size*size*100` directly), related texcoords to vertex shader/interpolators (pack x, x-1, x+1, y into one vec4 interpolant), per-fragment only what varies per fragment.
- Lookup tables: bake expensive functions into 1D/2D/3D textures (filtering gives free interpolation, 4 functions per RGBA). Win only if compute-bound and lookups are coherent; losing if already bandwidth-bound (checkerboard mask texture beat modulo math).
- Remove inner-loop branches by splitting programs and geometry (see GG2-34). Write masks (`.xz =`) tell the compiler to skip unused channels/fetches.
- Profile by experiment: time every change separately (driver recompilation can undo a "win"); add ALU work to test compute-bound, shrink textures/formats to test bandwidth-bound, underclock core vs memory; CPU profilers mislead at blocking API calls.
- Modern: use vendor tools (Nsight, RGP, PIX, RenderDoc) for occupancy/bottleneck counters rather than hand-tuning ILP.

## Stream compaction via scan + search/gather (pre-compute-shader) [GG2-36]
- Filtering = variable output from fixed-output stages: emit a null record (e.g. +inf) per rejected element, then compact. Don't compact with bitonic sort (O(n log^2 n)); scan is ~0.5*log2(n) times faster.
- Scan of "is-null" flags gives, per element, how many nulls lie to its left = how far left it must move; log2(n) passes, each `count[i] += count[i - 2^k]` (Hillis-Steele). Last value = total nulls, so output length = N - nulls.
- (legacy: no scatter in fragment shaders, so each output slot binary-searches the monotonic running sum, log n gathers or one looped pass with dependent reads.) Compute shaders scatter directly.
- Use case: breadth-first tree traversal as repeated "test pairs -> drop non-overlapping -> expand children -> compact" rounds (BVH-BVH collision, adaptive Loop subdivision, ray-path termination/spawning, marching cubes culling). Keep each work item self-contained (carry neighbour coordinates, not pointers) so compaction needs no pointer fixup.
- Pitfall (adaptive subdivision): all triangles sharing a vertex must compute identical positions, so sum neighbour contributions in sorted order (float add is non-associative) and stop the compiler reordering them. T-junctions between finished and still-subdividing triangles need sliver fill.
- Modern: `atomicAdd` on a counter, or wave-level prefix (WaveActiveCountBits/WavePrefixCountBits) plus one atomic per wave; indirect dispatch/draw from the resulting count to avoid CPU readback.

## Integer AES on the GPU: parallelism depends on cipher mode [GG3-36]
- With real integer/bitwise ops (SM4+), table-driven AES maps cleanly: unpack 16 B into a 4x4 byte state, then SubBytes+ShiftRows fused, MixColumns+AddRoundKey fused, final round skips MixColumns. Fuse adjacent steps to cut table fetches.
- Precompute the key schedule on the CPU; S-box and MixColumns GF(2^8) multiplication results (x2,x1,x1,x3 / decrypt xe,x9,xd,xb) live in lookup tables (texture-buffer/structured buffer beat uniform arrays). Runtime is dominated by table fetches.
- Cheap loops are fine on SM4+ hardware: no need to unroll the round loop.
- Measured (8800GTS): vertex+transform-feedback 53 MB/s, fragment path 95 MB/s (1.7x CPU openssl at 55 MB/s): fetch-bound, only marginal win over CPU.
- Mode decides parallelism: ECB and CTR parallelise fully (ECB leaks patterns, so prefer CTR); CBC encrypt is serial (needs previous ciphertext) but CBC decrypt is parallel (all ciphertext known).
- Modern: AES-NI on CPU is far faster than table AES on GPU; use GPU crypto only for bulk CTR/GCM workloads, with shared-memory tables to avoid bank conflicts.

## GPU random numbers: Tausworthe+LCG+Box-Muller, Wallace [GG3-37]
- Needs: period >= n^2 for n samples, good statistical quality, and independent non-overlapping substreams per thread (seed each thread differently; the state must live in registers).
- Reject big-state generators (Mersenne twister, lagged Fibonacci: per-thread global-memory state) and MRG (needs 32-bit mod/div). Use a hybrid: 3-component Tausworthe (taus88) XORed with a 32-bit LCG (`z = 1664525*z + 1013904223`; mod 2^32 is free). Coprime periods multiply to ~2^121 and hide each other's defects. State is 4 uint; Tausworthe seeds must be > 128.
- Tausworthe step: `b = ((z << S1) ^ z) >> S2; z = ((z & M) << S3) ^ b`. Uniform float: `2.3283064365387e-10 * x` (2^-32).
- Gaussian transform: choose branch-free Box-Muller (`r = sqrt(-2 ln u0); n = r*(cos 2pi u1, sin 2pi u1)`). Rejection methods (ziggurat 2% slow path, polar 14% reject) cost the whole warp when one lane loops (polar: 1.6 -> 3.1 expected iterations).
- Wallace: keep a pool of Gaussian numbers in shared memory, apply small orthogonal transforms (4x4 Hadamard in registers) after a random permutation (LCG over thread id mod k/d); permutation quality matters more than bank conflicts. Needs chi^2 correction. Gives 5.3 G samples/s (1.2x Box-Muller, 26x quad-core CPU) but burns shared memory and registers, so it can lose in real simulations.
- Pitfall: fixed non-random permutations fail statistical tests; initialise pools from a CPU generator (Mersenne twister + ziggurat) overlapped with GPU work.
- Modern: Philox/PCG counter-based RNGs (cuRAND/Random123) give trivial substreams, no state.

## Seismic migration: GPU port methodology (stencil convolution) [GG3-38]
- Port by profiling: take the hot kernel (65% of runtime was wave propagation), require large data parallelism (400x400 grids x frequencies), and keep data resident on the GPU; transfer only inputs per frequency plane and the final image. Check PCIe need against profiled rates (~20 MB/s needed vs GB/s available), since PCIe scales slower than GPU FLOPS.
- Propagator = degree ~15 Chebyshev polynomial of a Laplacian approximated by two 1D filters (cross-shaped stencil): `T_n = 2x T_{n-1} - T_{n-2}`. Recursion is serial but parallelism is across grid points.
- Tiling: load tile + halo into shared memory (48x32 complex tile, 48x8 threads, ~12 KB of 16 KB) with a coalescing-friendly thread mapping, then use a different mapping for compute. Aim for ~30 ALU ops per byte loaded.
- Texture reads for the input grid and a velocity-indexed coefficient lookup table (random access); filter taps in constant memory.
- Watch register pressure (threads x regs vs register file); bigger tiles that block co-residency of two thread blocks lose. Result 8-15x over tuned single-core CPU.
- Modern: same structure in compute shaders (groupshared tile + halo, `GroupMemoryBarrierWithGroupSync`); fuse the Chebyshev iterations on-GPU instead of looping on the CPU.

## Parallel prefix sum (scan) [GG3-39]
- Exclusive scan `[3 1 7 0 4 1 6 3] -> [0 3 4 11 11 15 16 22]`. Naive Hillis-Steele is O(n log n) work and needs double buffering; use the Blelloch work-efficient version: up-sweep (reduce tree), set root = 0, down-sweep (`t = x[l]; x[l] = x[r]; x[r] += t`): 2(n-1) adds.
- Bank conflicts: tree strides double per level, up to 16-way conflicts. Pad shared index: `idx += idx / NUM_BANKS` (`CONFLICT_FREE_OFFSET(n) = n >> LOG_NUM_BANKS`); load the two elements from separate halves. (Banks = 32 on current GPUs.)
- Large arrays: scan per block, write block totals, scan the totals, add each block's increment back. Pad to a multiple of block size; no special last block.
- More work per thread: 8 elements/thread via 2 float4 loads with a sequential scan in registers, and fully unrolled loops (block size fixed). Up to 20x CPU, 7x the OpenGL scan (no shared memory / scatter there).
- Apps: stream compaction = predicate flags -> scan -> scatter to the scanned address. Summed-area table = row scan, transpose, row scan again; box filter `(s_ur - s_ul - s_lr + s_ll)/(w*h)` gives variable-width blur (DOF) at constant cost per pixel. Use float32 (large sums lose precision).
- Radix sort: per bit, `split` = enumerate falses via scan, `d = b ? i - f + totalFalses : f`, scatter (a perfect permutation); sort shared-memory-sized chunks, then merge chunks with a bitonic merge of the p smallest elements.
- Modern: use library scans (CUB/Thrust, decoupled look-back single-pass), warp shuffle/wave intrinsics for the intra-warp level.

## Incremental Gaussian weights [GG3-40]
- Avoid `exp()` per tap in a blur loop (and avoid coefficient texture lookups competing with the two texture fetches): generate weights by recurrence with 1 multiply each.
- Polynomial forward differencing fails for Gaussians (polynomials grow, Gaussian decays). Use forward quotients instead: the second quotient is constant.
- `g0 = 1/(sqrt(2pi) sigma); g1 = exp(-0.5*d*d/(sigma*sigma)); g2 = g1*g1; loop: use(g0); g0 *= g1; g1 *= g2;` (d = tap spacing; scalar form; vec form packs g0,g1,g2 and updates in one vector multiply). Exact in exact arithmetic; one exp total.
- Error grows quadratically in tap count (g1 linearly): 8-bit accuracy to ~360 taps relative to the fringe, ~3400 relative to the centre; with g2 = g1^2 the limit is sigma <= ~934, so irrelevant in practice (sigma rarely > 100). Compute g1 and g2 by separate exps for extra precision.
- Separable passes with `support = 3*sigma`; sample symmetric +/-i taps with one weight, normalise by sum. Gain >= 15%; saves texture fetches, useful when the loop must be unrolled.
- Modern: also exploit bilinear fetch to merge adjacent taps (half the fetches), or compute weights in the shader from uniforms as here.

## Geometry shader for compact variable-length feedback [GG3-41]
- Problem: pixel/vertex stages have fixed output size and no cross-thread view, so histograms, DCT blocks >128 bit, Hough maxima and corner lists did not map; reading whole images back to the CPU saturates the bus.
- Pattern: pre-process per pixel in a pixel shader (gradients, Hough votes, "is local max" flag), then one GS thread (or several, each on a partition) scans that buffer and emits only a few scalars at self-incremented x positions or into a stream-out buffer; CPU reads back bytes, not images. Hough map: Hough-space -> image-space PS (one quad, each texel sums line pixels) then GS emits maxima. Count can be written as the first scalar or via an occlusion query.
- Histogram: each GS thread handles an image partition; all write to the same 256-bin target with additive blending (GL_ONE/GL_ONE) on a float target, with clamping disabled.
- Guidelines: a single GS thread underuses the GPU, so split the input; per-pixel work belongs in a PS pre-pass; D3D10 GS output cap is 1024 scalars per invocation so partition accordingly; traverse the input in tiles (e.g. 64x64) for texture-cache locality. 3-4x fps and <1 MB/s bus versus 232 MB/s for the CPU readback version, scaling with multi-GPU.
- Modern: compute shader + atomics (`InterlockedAdd` on histogram/append buffers), indirect args from a counter buffer; GS emission is slow on modern GPUs, so avoid it for this.

