# Image processing & post effects

Rules from GPU Gems; tags → [index.md](index.md). "Modern:" bullets are later additions, not from the book.

## Screen-space glow / bloom [GG1-21]
- Pipeline: render glow sources only (emissive colour x mask, everything else black) -> low-res target (1/3-1/4 res per axis, 256x256 was enough) -> separable blur -> additive blend over scene.
- Store glow mask in diffuse alpha (RGB*A = source intensity): artists control glow brightness/colour per texel with no extra texture.
- Blur is low-frequency, so low resolution costs no quality; separable = two 1D passes (N+M taps not NxM). Any pair of 1D profiles is valid, not just Gaussians. Widen the kernel by repeating the blur on the blurred result rather than adding taps.
- Low-res source aliases and flickers as thin emissive strips move (one texel spreads into a large glow). Fix: black "fog" applied only when rendering the glow source, so distant sources fade out before they shimmer.
- Temporal ramps are cheap art knobs: add dimmed previous-frame glow source for streaking / after-image (feedback gain must stay <1 or it saturates to white); animate blend weights, fog colour/density for pulsing atmosphere.
- Pitfall (legacy D3D): sample at texel centres (+0.5 texel offset in D3D9); 8-bit kernel weights need error-diffusing rounding (carry quantisation remainder to next weight).
- Modern: do it in HDR with a thresholded downsample chain + Karis average (firefly control) and tent-filter upsample (dual filtering) instead of one big blur; additive blend before tonemapping.

## Colour controls (levels, curves, matrices) [GG1-22]
- Levels per channel: `out = pow((in-inBlack)/(inWhite-inBlack), inGamma)*(outWhite-outBlack)+outBlack`; pre-divide by 255 on CPU, skip default terms; per-channel gamma needs 3 pow().
- Curves / any per-channel remap: bake artist's Photoshop curve onto a 1x256 gradient ramp and look up `OutColor.r = tex1D(ramp, c.r).r` (g, b likewise). Exactly reproduces arbitrary curves (cross-processing, faded film).
- Full RGB->RGB grading: 3D LUT lookup `tex3D(lut, c)` (256^3 too big then; modern: 16^3-32^3 with trilinear, sample at half-texel-inset coords, apply in log/after-tonemap space).
- Grayscale: `dot(c, float3(0.222,0.707,0.071))` (Rec.709 luma; weights sum to 1). Pure blue maps to ~7% grey, so artistically retune weights. Use luma as 1D index into a colour ramp for duotone/tritone/heat-vision.
- Linear colour ops are one 3x3 `mul(M, c)`: brightness = scale about (0,0,0); saturation = scale against (1,1,1) diagonal (lerp to luma); hue = rotate about (1,1,1); contrast = scale about mid grey (0.5). Concatenate all matrices on CPU, ship one matrix.
- Pitfall: do grading on linear or consistently-encoded data; Levels/Curves from Photoshop assume display-referred (gamma-encoded) values.

## Depth of field survey [GG1-23]
- CoC from camera: `coc = abs(aperture*focal*(d-focus)/(d*(focus-focal)))`; from depth-buffer z collapse to `abs(z*CoCScale + CoCBias)` (scale/bias from znear, zfar, focus, aperture, focal length) so the shader needs one MAD.
- Technique ladder: ray-traced / accumulation-buffer (correct visibility+shading, passes ~ CoC area, ghosting if undersampled) > layered (2.5D, fails on objects spanning depth) > forward-mapped splatting (best post quality, expensive sprites) > reverse-mapped z-buffer blur (fastest, one pass).
- Reverse-mapped: blur amount per pixel from its own depth; pick mip/blurred-copy by CoC (mip LOD via explicit derivatives / textureGrad). Cheap but three artifacts, worst first: depth discontinuity (sharp pixel next to blurry one; a blurry foreground cannot bleed over sharp background), bilinear magnification blockiness, pixel bleeding (in-focus colour leaks into defocused neighbours).
- Fixes: jitter sample position proportional to CoC (noise reads better than stair-stepped squares in motion); add a uniform CoC bias; render objects in separate layers and DoF each, compositing after; avoid focal plane far into scene.
- HDR matters: blurring clamped highlights makes bokeh dull; blur linear HDR values (see [GG1-26]).
- Modern: gather DoF with disc/Poisson taps, near/far split CoC, premultiplied-by-CoC weights and scatter-as-gather for bokeh; half-res with depth-aware upsample.

## High-quality filtering and analytic antialiasing [GG1-24][GG1-25]
- ALU/texture ratio on GPU favours texture fetches; hardware gives only box/bilinear+mip, so custom kernels (3x3 convolution, edge detect, bicubic) are worth it where quality counts. Use unmipmapped textures and exact texel steps (1/width, 1/height) for convolution.
- Bicubic resample: kernel `(A+2)|x|^3-(A+3)|x|^2+1` for |x|<1, `A|x|^3-5A|x|^2+8A|x|-4A` for 1<|x|<2, A=-0.75 (negative lobes sharpen); or Mitchell-Netravali B=C=1/3 (B=1,C=0 cubic B-spline; B=0,C=1/2 Catmull-Rom). Bake weights into a 256x4 float LUT indexed by frac(uv): 16 taps + 5 LUT reads.
- Modern: bicubic in 4 bilinear fetches by exploiting linear filtering weights; separable 2-pass when the kernel allows.
- Sobel edge: `sx = g20+g22-g00-g02+2(g21-g01)`, `sy` likewise, edge if `sx^2+sy^2 > thr^2` (compare squared, no sqrt). Constant kernels: hand-fold zero terms.
- Procedural antialiasing: integrate the function over the pixel footprint instead of point sampling. Footprint `w = abs(ddx(v))+abs(ddy(v))`; for stripes take difference of the analytic integral at v-w/2 and v+w/2, divide by w, clamp. Expose an oversample factor for extra softness.
- Filter width helper: `fw = max(abs(ddx(v)), abs(ddy(v)))`; deliberately overestimates (blur) rather than underestimates (alias). Filtered checker: integral of a square wave via `BUMPINT(x)=floor(x/2)+2*max(frac(x/2)-.5,0)`.
- Trade-off: analytic AA (45 ALU) vs 1D/2D stripe texture with mipmaps (14 ALU, ~3x faster, limited close-up precision). Hardware MSAA does not re-evaluate shading, so keep shader AA when procedural detail is high-frequency.
- Video decode: YCbCr 4:2:2 -> RGB BT.601 `Y'=1.164(Y-16/255)`, `R=Y'+1.596Cr'`, `G=Y'-0.813Cr'-0.392Cb'`, `B=Y'+2.017Cb'` (chroma centred at 128/255); gamma via 1D LUT.
- Legacy: GG1-25 fakes ddx/ddy by storing log2(texture width) in each mip level of a texture and reading the chosen level (breaks outside the mip range); obsolete, ddx/ddy/fwidth are universal.

## OpenEXR / HDR image storage and display [GG1-26]
- Store scene-linear HDR (values proportional to luminance) in 16-bit half RGBA: 5-bit exp, 10-bit mantissa, max 65504, min ~6e-8, 1024 values per stop (an 8-bit gamma 2.2 image has only 235 levels across 8 stops, half has 8192).
- Do image processing (blur, DoF, motion blur, compositing `over`, AA) on linear HDR data; clamped 0-1 inputs give dim blurred highlights, and darkening an LDR image turns clipped areas grey.
- Display chain: linear -> multiply by exposure (2^stops) -> optional film/tone curve (LUT) -> `pow(c, 1/gamma)` (monitor ~2.2; measure from luminance L(0.5)/L(1) = 0.5^gamma). Exposure belongs before gamma.
- EXR essentials: channels typed independently (RGBA half, depth float), required header attributes (dataWindow/displayWindow, compression, lineOrder), lossless PIZ (wavelet, best for grainy photos ~35-55%), ZIP (fast decode), RLE (flat areas), or none for fastest IO.
- HDR environment maps must not clip the sun; use HDR images for image-based lighting.
- Modern: render targets RGBA16F (or R11G11B10F where alpha not needed), scRGB/HDR10 output, tonemap (ACES/AgX) instead of clamping.

## Image-processing framework design [GG1-27]
- Model post-processing as a filter graph: source ops (load), filters (one full-screen pass with a fragment program), sinks (display); pull-based evaluation with per-node dirty flags so only changed branches recompute.
- Each filter = fullscreen quad + input texture bound + shader; adding a filter means writing only a shader plus uniform setters. Share shader/pipeline resources via a manager.
- Keep intermediates on the GPU as half-float render targets; never round-trip through CPU memory; ref-count / pool target textures between nodes.
- Float intermediates avoid clamping until the final normalise; floating point also matches perceptual (log-like) precision in linear space.
- Legacy: pbuffer + render-texture + rectangle textures; modern: framebuffer objects/render graphs with transient target aliasing.

## Octree (N^3-tree) textures [GG2-37]
- Parameterisation-free texturing: store colour in an octree around the mesh, look up with the 3D object-space position; memory only where surface exists, no seams or distortion.
- GPU layout: 3D RGBA8 "indirection pool" of NxNxN grids; each cell holds either an index to a child grid (RGB, alpha 0.5), leaf data (RGB, alpha 1) or empty (alpha 0). Lookup per depth: `P = (I_D + frac(M*N^D)) / size`; loop to a fixed depth with early exit; 24-bit addressing. Use texture repeat wrap to avoid the frac.
- Round decoded 8-bit indices: `floor(0.5 + 255*v)`.
- Linear filtering needs 8 neighbours present: enlarge the node-intersection box at build time so all interpolation samples exist. Mipmaps: LOD pool storing each node's average colour; stop the descent at the LOD depth from derivatives.
- Painting: update only modified leaves (glTexSubImage3D) from a CPU-side tree copy. Bake to 2D for production: render in UV space sampling the tree, then push-pull colour extrapolation (alpha-weighted mip collapse) to prevent background bleeding at seams.
- Modern: sparse virtual textures / sparse voxel octrees / brick maps; use compute shaders for updates and bindless indirection.

## Rasterised final gathering for GI [GG2-38]
- Two-pass GI: cheap first pass (grid photon map -> vertex irradiance), then final gather per visible point; gather is the bottleneck, so compute at every pixel with rasterisation instead of sparse interpolation.
- Parallel clustering: pick one global ray direction at a time (N directions over the sphere) and trace all points' rays together via a parallel projection of the scene; depth peeling (far to near, reversed depth test) finds each point's nearest hit. Terminate peeling when <~2% fragments remain.
- Visible-point buffers (position, normal, colour) can also be lightmap texels or vertices; jitter projection for AA and camera position for physically correct DoF (no edge bleeding).
- Direct light separately (shadow maps; area lights as many point samples; IBL via importance sampling, not uniform). Sum direct and indirect.
- Pitfalls: aliasing/leaks like shadow maps (fix like shadow maps); flicker from random photons - iterate gather bounce by bounce with quasi-Monte-Carlo instead.
- Modern: replaced by hardware ray tracing / DXR, light probes, voxel or screen-space GI; idea survives in reflective shadow maps and bake pipelines.

## GPU progressive-refinement radiosity [GG2-39]
- Texels are radiosity elements (two textures per polygon: radiosity and residual). Shoot from the element with the highest residual power (energy x area); pick it with a mip-reduce + 1x1 z-buffer sort (depth = 1/power, colour = ID); empty buffer = converged.
- Invert shooting into gather: each shot is a visibility pass (item buffer from shooter, polygon IDs) plus a reconstruction pass drawing receivers ortho at texture res and evaluating visibility + analytic disc form factor per texel. Avoids scatter writes.
- Single-pass hemispherical (parabolic/stereographic) projection in the vertex shader replaces 5-face hemicube; compare IDs, not depths; tessellate since edges project to curves.
- Adaptive subdivision: quadtree per polygon with 16x16 leaf textures; split when radiosity gradient (not value) is large, counted with occlusion queries on discarded fragments.
- Perf: occlusion queries to skip invisible surfaces, shoot at lower resolution (substructuring), batch shooters. ~10k elements at ~2 fps (2005). Real-time hybrid: low-res indirect-only radiosity + separate direct light.
- Modern: GPU lightmappers (path traced), probe volumes, compute-shader radiosity.

## GPU computer vision [GG2-40]
- Vision = chains of per-pixel filter passes; ping-pong float textures between passes; do heavy per-pixel maths on GPU and read back only small results (flags, sums).
- Radial undistortion: per output pixel offset coords by `1 + k1 r^2 + k2 r^4 + ...` from calibrated k's and resample.
- Canny on GPU: separable Gaussian (~15 taps) -> gradient magnitude + quantised direction -> non-maximum suppression along gradient (compare to forward/backward neighbours, threshold adjustable at runtime).
- Reductions: sum a buffer by row-sum then column-sum (or mip/tree reduction). Used for image moments: centroid = (M10/M00, M01/M00) by outputting (1, x, y, ...) per pixel in a 4-channel float and summing; also for building normal-equation matrices (VideoOrbits 8x8 Ax=b) solved on CPU.
- Colour segmentation in HSV with threshold to a tracked mean (update mean from the segmented region sum each frame).
- Feature vectors (128-D gradient-orientation histograms, 16 cells x 8 bins): rasterise points, one point per vector element, with per-point texcoords selecting the neighbourhood.
- Modern: compute shaders with shared-memory reductions/histograms and subgroup ops replace the render-to-texture tricks.

## Deferred filtering for custom data formats [GG2-41]
- When data lives in a nonstandard layout (compressed/VQ volumes, flat 3D textures, sparse tiles), do not hand-filter per fragment: reconstruct once per texel into ordinary 2D textures, then let hardware filtering do the rest.
- Cost example: by-hand trilinear = 8 reconstructs x 4 instr + 8 fetches + 14 lerp = 54 instr/sample; deferred = 2 fetches + 1 lerp = 3 instr. Observed 2-10x speedups, sometimes faster than nearest (which re-reconstructs per sample).
- Axis-aligned slicing loop: reconstruct slice i+1, then for every sample slice between i and i+1 do `lerp(texI, texJ, axisLerp)` (axisLerp is constant per slice) and shade. Only two slices resident, so memory is ~2D.
- Win grows with filter support (cubic etc.) and reconstruction cost; also fixes cache-miss storms (once per texel instead of 8x per fragment).
- Pitfall: splits the fragment program; breaks when the texture read depends on prior computation.
- Modern: compute shader or bindless/virtual-texture decode into a cached tile/atlas, then sample with hardware filtering (same "decode once, filter in HW" idea).

## Conservative rasterization [GG2-42]
- Overestimated = every pixel whose cell touches the triangle; underestimated = cells fully inside. Equivalent to dilating/eroding the triangle by the pixel cell. Use for collision, occlusion/visibility, voxelization where missed pixels give wrong results; raising resolution never guarantees correctness.
- Algo 1 (optimal polygon): in the VS move each vertex along the semidiagonal(s) of the quadrant(s) of adjacent edge normals (1, 2 or 3 points, so 9-vertex fan, degenerate tris collapse extras). Fill-optimal, vertex-heavy.
- Algo 2 (bounding triangle + AABB): in clip space edge plane = cross(cur.xyw - prev.xyw, prev.xyw); shift `plane.z -= dot(hPixel, abs(plane.xy))` (underestimate: `+=`); new vertex xyw = cross(plane0, plane1). Poor fit for acute triangles, so pass the dilated AABB and `discard` fragments outside it in the PS. Cheap vertex work, more fill.
- Conservative depth: min/max depth per cell from the triangle plane at the pixel corner along the plane normal (zmax = corner toward normal); return max depth if ray misses the plane.
- Pitfalls: near-plane clipping breaks the construction (clip edges first); near-degenerate/grazing triangles lose precision, so treat signed distance < eps as back-facing and emit standard vertices.
- Modern: hardware conservative raster (D3D12 tier / VK_EXT_conservative_rasterization / GL_NV_conservative_raster) and geometry shaders/mesh shaders; use it instead.

## True impostors (multi-height-field billboards) [GG3-21]
- A camera-facing billboard whose texcoords are rotated into 3D; per-vertex view rays are interpolated, so each pixel ray projects to a 2D slice of a volume stored as up to 4 height fields in RGBA channels.
- Opaque: linear ray march then binary search refinement (relief-mapping style); GPU loops cannot early-out cheaply, so fixed step count (10 linear + 8 binary).
- Translucent/refractive: instead of binary search, treat the W-axis points as linear segments per height field, intersect, refract with a constant or per-texel index, continue marching, sum path length for absorption/translucency (~20 steps).
- Cost is fill-rate bound, so LOD is intrinsic (small on screen = cheap). Pitfall: billboards occlude neighbours, so CPU depth-sort to limit overdraw. 250k asteroid impostors ran 10-12 fps (6800 Go) to 35-40 fps (7800 SLI).
- Modern: mesh/compute-based impostor atlases (octahedral impostors with depth), or real geometry via mesh shaders/Nanite-style LOD.

## GPU normal-map baking [GG3-22]
- Rasterize the low-poly "working" model into UV space; interpolated position + cage vector give a ray per texel; ray-trace the high-poly reference from the cage inward; take the hit closest to the cage; convert world normal to tangent space with the interpolated tangent basis. Reference mesh needs no UVs.
- Artist-editable cage (extruded working mesh) controls ray casting; if the cage leaves the grid, clip ray origin to the grid AABB first.
- Acceleration: uniform grid (3D texture of tri-list pointers) + 3D-DDA (Amanatides-Woo: `tmax = (cellBound - origin)/dir`, `tdelta = abs(cellSize/dir)`, step the axis with min tmax). Works because working and reference surfaces are spatially coherent.
- Memory example (700k tris): 256^3 R32F grid 64 MB + 4096x2048 tri-list 32 MB + positions 8 MB + normals 4 MB = 108 MB; positions/normals can drop to FP16/RGBA8. 24-bit float index limit.
- Antialias by tracing several jittered rays or accumulating N jittered passes (cost linear in N). Clear the map to mid-blue (not black) so mips stay sane; also pad/dilate; render mips explicitly.
- Legacy: SM3 256-iteration loop cap (nested loops / multipass with stencil + tiling). Modern: compute/RT-core bakers (hardware ray tracing, BVH) replace the grid.

## Low-res off-screen particles [GG3-23]
- Render particles into a 1/2-1/8 scale target (scale not limited to powers of two); soft smoke/fog has low frequencies, so loss is small. Skip for high-frequency debris. Fixes worst-case full-screen overdraw: 25 fps to 51 (4x4 mixed) at 1600x1200.
- Depth: downsample scene depth with MAX of 4 samples (shrinks silhouettes, particles encroach on solids) instead of point sampling, which causes halos around foreground objects. Application-specific hack, no correct answer (same for MSAA depth resolve).
- Soft particles for free: `zFade = saturate(scale*(myDepth - sceneDepth))`, multiply alpha.
- Blending into the offscreen target: clear to black; RGB = normal src-alpha blend; alpha channel = product of (1-a) via SrcBlendAlpha=Zero, DestBlendAlpha=InvSrcAlpha; compose with `dst*A + RGB`. Additive particles need a separate target.
- Mixed resolution: Sobel on low-res color/alpha to find blocky edges, compose low-res where no edge (writing stencil, `discard` where edge), then re-render particles at full res only where stencil is unset. Linear filtering can leak blocky texels; bias mip LOD by 1-2 for the low-res pass if needed.
- Modern: same idea as half/quarter-res transparency with nearest-depth upsampling (bilateral) or depth-aware upsample; read depth directly as SRV.

## Linear-space lighting and gamma [GG3-24]
- Light is linear; displays are not (gamma ~2.2, not exactly sRGB): doubling a pixel value does not double light. Do all lighting/blending/filtering in linear space; encode only at the very end.
- Decode color textures (albedo, light colors; JPEG/photos/paintings) to linear; do NOT decode normals, alpha, heights, masks, linear HDR maps. Use `*_SRGB` texture formats so hardware linearizes before filtering and mipmapping (free, correct); manual `pow(c, 2.2)` filters wrongly.
- Output: sRGB framebuffer/render target (blend happens in linear, alpha not encoded) or `pow(c, 1/2.2)` (`sqrt` for gamma 2.0) as the last op of the last post pass. Never keep processing an already-corrected image as if linear.
- Symptoms of getting it wrong: color tint shifts as light brightens/dims, yellowish white speculars, too-dark corners/falloff, wrong mip brightness along edges, mip-level pulsing, waxy/blue-green-edged SSS. "Two wrongs" (nonlinear tex + no output correction) looks passable but breaks lighting.
- Intermediate buffers: 8-bit linear loses dark precision; use FP16 or sRGB formats. Give users a gamma calibration option.
- Modern: HDR scene in FP16 -> tonemap -> sRGB/PQ output transform; sRGB formats are universal.

## GPU vector art with Bezier curves [GG3-25]
- Render closed paths: triangulate the interior (filled normally) and each curve's Bezier convex hull; assign procedural coords per hull vertex, interpolated perspective-correctly, then test sign in the PS. Resolution independent, works under any 3D transform, no tessellation artifacts.
- Quadratic: coords (0,0), (1/2,0), (1,1); pixel inside test `u*u - v` (sign flips for concave side). Cubic: classify by discr(I) of inflection polynomial (serpentine >0, loop <0, cusp =0; also quadratic/line/point degenerate cases) and use [k l m] coords, test `k^3 - l*m`; flip orientation when required (d1<0 for serpentine).
- Pitfalls: loop curves must be split at the double-point parameter if it falls in [0,1]; Bezier convex hulls must not overlap (subdivide); cubic coord assignment needs exact control points (grid-snapped) for robust classification.
- Antialiasing: signed distance `sd = f / |grad f|` using `ddx/ddy` of the interpolated coords (`fx = 2*p.x*px.x - px.y`, etc.); `alpha = 0.5 - sd`, clip if <0, saturate at 1. Only for interior curve edges; hull/triangle edges rely on MSAA.
- Alternative without triangulation: stencil-invert triangle fan from path points, then draw curve segments as quadratic elements (Kokojima).
- Modern: signed distance fields/MSDF text (Valve SDF, msdfgen) or compute-based analytic coverage (Slug, Pathfinder, Vello); GPU coverage via mesh shaders.

## Color-based object detection and centroid [GG3-26]
- Mask: compare chromaticity, not raw color, to survive lighting changes: `n(c) = c / max(dot(c, 1/3), 0.001); mask = distance(n(pix), n(target)) < threshold`. Pick threshold small enough to avoid noise, large enough for lighting variation.
- Centroid on GPU: build (x*m, y*m, m) per pixel with coords normalized to [0,1], reduce to 1x1 by repeated 4x4 downsample (4 bilinear fetches at texel corners = 16 pixels; 2x for non-square), then divide `xy / max(z, 0.001)`. Area (z) estimates distance: scale ~ `1/sqrt(area)`.
- Non power-of-two sizes average over padded area, so rescale by the area ratio. Needs 32-bit float precision or the tracked position bands/jitters.
- Compositing overlay uses premultiplied alpha: `(1 - d.a)*p + d*p.a` form.
- Pitfalls: interlaced video (deinterlace/progressive source); lighting-sensitive threshold.
- Modern: compute shader reduction (wave/atomic sums) or mip-chain generation for the mean; use HSV/YCbCr chroma.

## Post-process motion blur from depth [GG3-27]
- Reconstruct world position per pixel from depth: `H = float4(uv.x*2-1, (1-uv.y)*2-1, depth, 1); D = mul(H, invViewProj); world = D / D.w`. Reproject with previous frame's ViewProj; `velocity = (curNDC - prevNDC) / 2`.
- Blur: average N (e.g. g_numSamples) color taps along the velocity from the pixel (`uv += velocity` per tap). Camera-motion only: near terrain blurs more than distant.
- Dynamic objects: write a per-pixel velocity buffer (current vs previous transformed positions computed per pixel) and blur by that instead.
- Mask objects that should stay crisp (player car, weapon) via a mask texture or alpha channel.
- Same depth-to-world-position trick serves post-fog and DoF.
- Modern: velocity buffer + tile-max/neighbor-max dilation (McGuire) with depth-aware, jittered/stochastic taps; clamp velocity length to avoid smearing at screen edges; TAA reuses same reprojection.

## Practical post-process depth of field [GG3-28]
- Gather-only, no layers: blurring far is easy; the hard part is a soft near-field. Poisson gather and scatter-as-gather were rejected (sharp foreground silhouettes, ringing below ~25% of max-CoC taps, hard edges); the shipped fix is to blur the near CoC itself.
- Pipeline (4 stages): (1) downsample color 4x4 (to 1/4 res per axis) and compute near CoC per pixel as max over the 4x4 depth block; (2) Gaussian-blur that image (bilinear tap pairs, separable); (3) fix up `coc = 2*max(blurred.a, shrunk.a) - shrunk.a` (= max(D0, 2*Db - D0), keeps near objects fully blurred at their silhouette) then 3x3 blur it; (4) full-res pass: far CoC from depth, `coc = max(near, far)`, blend between original, small blur (5 taps = 17 px, ~1.4 px Gaussian), medium blur (~3.6 px), large blur with piecewise-linear weights.
- Piecewise-linear CoC from artist params (near start/end, far start/end, blur radii) rather than lens equations: `saturate(scale*depth + bias)`; thin-lens CoC grows fast in front of focus and is bounded behind. Skip sky (do not blur depth > 1e6).
- Skip reading the center sample: use premultiplied blend with the framebuffer (center alpha = 0). Store depth as FP32 distance, negative for the first-person view model to give it separate DoF settings.
- Budget ~9.6 fetches/px, 1.3 writes/px, 6 render-target switches. Specify the large blur in pixels at 480p-normalized resolution for resolution independence.
- Limits: in-focus bleeds onto blurred background; too-large near radius smears the whole screen into haze; transparents use the CoC of what's behind (draw after DoF, bias mips).
- Modern: scatter-as-gather bokeh with CoC-weighted taps, half-res near/far layers, bokeh sprite scattering in compute, Karis-style weighted downsample.

