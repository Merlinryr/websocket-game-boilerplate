# Pipeline performance & shader integration

Rules from GPU Gems; tags → [index.md](index.md). "Modern:" bullets are later additions, not from the book.

## Bottleneck-driven optimisation [GG1-28]
- Loop: identify bottleneck, optimise only that stage, repeat; the bottleneck changes within a frame, so test per pass/draw group. A pipeline is only as fast as its slowest stage.
- Isolate by varying one stage's load: ROP/framebuffer = shrink color/depth bit depth; texture bandwidth = large positive mip LOD bias (or smaller textures); fragment shading = change resolution (after ruling out ROP) or shader length; vertex = change vertex shader length; vertex/index fetch = shrink vertex format; none move = CPU bound (underclock CPU to confirm).
- When adding test instructions, make them real work; constant-register no-ops survive compilers, literal no-ops get optimised away.
- CPU: avoid locks/reads of surfaces the GPU is using (stall + pipeline refill); maximise batch size (texture atlases/arrays, matrix palette indexed per instance, branch in shader to merge variants, put per-draw data (e.g. gloss) in textures/vertices instead of constants). Modern: instancing, indirect draws, bindless/texture arrays, persistent mapped buffers.
- Vertex: indexed meshes ordered for post-transform cache locality, 16-bit indices, smallest vertex formats (bytes for colors), derive third tangent-frame axis by cross product, hoist per-object math to CPU, pick the coordinate space that needs no per-vertex transform (light in object space), LOD vertex work (fewer bones/lights at distance).
- Fragment: depth-only prepass (no alpha-test/shading in it unless needed), roughly front-to-back order for early-z, lookup tables for complex functions, move linear-interpolable work to vertex stage, lowest precision (half/mediump), don't normalise everything (skip for length-preserving transforms, cube lookups), shader LOD, trilinear off where mip seams invisible.
- Bandwidth: compress color textures (DXT1/3/5; modern BCn/ASTC), always mipmap minified surfaces and fix blur with anisotropic filtering, never negative LOD bias; avoid 64/128-bit formats and MRT unless needed.
- Framebuffer: blending with dst factor != 0 = read+write; disable depth writes for blended effects, later passes, shadow maps; skip color clear if fully overwritten but always clear depth/stencil (early-z/HiZ depend on it); sky rendered last with depth-read-only, or first with depth off; 16-bit depth/color for small RTT effects (cube maps, shadow maps).

## Occlusion queries [GG1-29]
- Query = count of pixels passing depth/stencil/scissor tests while drawing a proxy (bbox) with color and depth writes off; draw the real object if count > 0 (or > threshold).
- Naive per-object query then immediate readback stalls the CPU until the GPU drains everything queued before it; never read results in the same frame you issue them.
- Pattern: use last frame's results. Object visible last frame: draw the object itself inside the query. Not visible: draw only the bbox inside the query. Visible objects thereby become occluders automatically, no manual occluder set needed. Cost: one frame of pop-in lag (fine at >30 fps); retest hidden objects every few frames to cut outstanding queries.
- Sort opaque front-to-back (occluders first), render translucents after as occludees only (they never write depth/occlude).
- Pitfall: bbox much larger than object, visible while object is occluded makes object toggle every other frame; use tight/per-animation bboxes (animate in place, union boxes when blending animations) and single box per animation, not per frame.
- Skip querying cheap objects (12-tri bbox costs about the same as ~200 tris on CPU side; worth it above ~1000 tris or with heavy pixel shaders); skip at high res for simple-shader objects (bbox overdraw can cost more than the object); skip when camera is inside/near the bbox (back faces culled gives false "hidden", or render both faces).
- Frustum cull on CPU first (sphere test, then box only if the sphere intersects planes); never use queries as the frustum test.
- Lens flares: avoid depth readback (stall, depth contents undefined after swap); instead issue a query that draws a 1 px (or e.g. 16x16 block) at the light's screen position/depth with depth test, and scale flare intensity by passed fraction, read next frame. Modern: conditional rendering/predication, HiZ occlusion culling in compute, or sample the depth buffer directly with a delayed/async readback.

## FX Composer / tool architecture [GG1-30][GG1-31]
- Tool lessons only: build the tool as interface-based plug-in objects registered by category (importers, shapes), so any object can expose optional interfaces (properties, serialization, clone) discovered by query; ref-count with smart pointers.
- A typed "connection parameter" (type, semantic, name, annotations, animation) as the single source of truth drives the property UI, serialization, and re-mapping of parameters when a shader is reloaded.
- Use targeted sender/receiver messaging for tight links; a global broadcast bus alone bloats.
- Shader-IDE UX worth copying: per-material live preview, red/blue outline for invalid/unsupported effects, error list that jumps to the offending line, shader-assembly/instruction-count panel for perf, annotation-driven widgets (e.g. UIOBJECT = POINTLIGHT binds a scene object to a parameter).

## Shader interfaces (Cg 1.2) [GG1-32]
- Problem: shaders needing variants (light type, normalisation method, texture source) via runtime `if` on a type id are slow and unmaintainable; instead write the shader against abstract interfaces and bind concrete structs at compile/link time.
- `interface Light { float3 illuminate(float3 P, out float3 L); }` with SpotLight/PointLight structs; shader loops `for i < lights.length` over an unsized array. Count and implementations are fixed at compile, so no per-pixel dispatch cost.
- Beats one-pass-per-light: avoids re-running vertex work, renormalising Nworld and refetching Kd for each light.
- Material trees: `Material.color(P,N,I,uv,lights[])`, `Texture.eval(P,N,uv)`; DiffuseMaterial holds any Texture, so materials and textures compose like a shade tree without editing source.
- Swapping an implementation means reconnect + recompile; cache compiled permutations. Modern: HLSL interfaces/classes (SM5), GLSL subroutines, SPIR-V specialization constants, or ubershaders with `#define`/function constants; same compile-time-specialisation idea.

## RenderMan to real-time shader [GG1-33]
- RenderMan has no `illuminance`/light-shader equivalent: either fixed light array/loop or one pass per light (additive); put light parameters in one "uber light" function + parameter macro list.
- Frequency matters: RenderMan shades per ShadingRate grid; on GPU choose rate per term: per-object (CPU) > per-vertex > per-fragment. Fur example: precompute hair normal on CPU/asset; compute T.L and T.V in vertex shader (error is small if curves are sampled finely where curvature is high; interpolation error of a cosine grows with sample spacing).
- Bake two-variable analytic terms (Kajiya-Kay: T.L, T.V into acos/sin form) into a 2D lookup texture; verify with a difference image.
- Vectorise: do `spec * pow(K, iroughness)` as float2 ops; fold constant factors (Kd, v*Kspec) into vertex outputs; avoid branches (both sides execute on that hardware, legacy; modern GPUs branch on uniform/coherent conditions).
- Result: 104 to 42 instructions with imperceptible difference; hardware matched PRMan highlights/colour placement. Lesson: a straight port works but is slow; profile instruction count, then relocate work by update frequency.

## Hardware shading in a DCC app (Cinema 4D) [GG1-34]
- Emulate the offline material as generated .fx source (string streams), one CgFX effect per material; load user .fx too, auto-building a GUI from parameter types/annotations; preserve values on reload when type/range still valid; open the file at the compile error.
- Per-vertex tangents from UVs: with neighbours' position/uv deltas, u = c*d - b*e, v = a*e - b*d, then Gram-Schmidt `ut = u - (u.n)n`, binormal = n x ut; vertex normal = average of adjacent face normals.
- Lights: cone light soft rim via `L1` = distance from axis / (tan(half-angle)*depth); shadow map per light (e.g. 256^2) rendered with no textures/shaders; hardware depth compare (`tex2Dproj`). Precompute costly specular-shape (pow, acos) as a 1D 1024-texel LUT per frame.
- Many lights: single pass looping over lights (generated shader block repeated per light) avoids re-normalising interpolated vectors; limited by instruction/texture/parameter counts, so count them first.
- Perf lessons: asymptotically ~9x offline renderer in Mpix/s, but texture creation/upload and shader compilation dominate short jobs, so cache and reuse them; plan threading early (give render threads a cloned scene); add frustum + occlusion culling for scene scaling; each advanced feature (FBOs, MSAA, shadows) narrows hardware portability.

## Baking high-quality content to real-time [GG1-35]
- Pipeline: author hi-res model + arbitrary offline shading; artist makes a skeleton low-res mesh with good UVs; tools bake geometry detail and shading into attribute maps/vertex colors via the offline renderer (ray per texel, custom shader outputs normals/tangents as colors).
- Normal map bake: pass 1 hi-res model-space normals into the low-res UV layout (low-res rendered transparent so it does not occlude); pass 2 convert to tangent space with the low-res tangents (binormal = n x t). Store n*0.5+0.5. Model-space maps are cheaper but unique to the mesh; tangent-space maps tile and reuse.
- Diffuse bake: disable ambient/specular, even light rig, low-res invisible to rays; expect residual lighting artifacts needing manual cleanup. Static reflection: bake cube/sphere maps with GI in the offline renderer.
- UV requirements: non-overlapping, minimal islands, smooth u/v flow (tangent generation depends on it), spill/average texels across island borders.
- Vertex format: position, normal, tangent (COLOR), N UV sets; derive binormal in the vertex shader. Modern: xNormal/Substance/Blender bakers, MikkTSpace tangents, cage-based ray projection.

## Integrating shaders into an application [GG1-36]
- Treat a shader/effect file as an external resource owning all render state (passes, techniques, programs), so the renderer is resource driven; prefer an effect system over loose vertex/pixel files plus ad hoc state. Modern: material/pipeline descriptions (glTF/MaterialX, PSO + reflection).
- Four data categories: scene info (app to shader contract: transforms, camera), material parameters (artist-tunable), renderer context (selected/shadow/depth-only), vertex format.
- Bind by semantic/annotation (`string Usage = "CameraTransform"`), not by variable name, so authors name freely; material params flagged by annotation with description/default/min/max for tools; resolve handles once at shader creation, never string-lookup per frame.
- Vertex layout: derive required components from the shader's input struct semantics; pack only those at asset-build time.
- Context = technique (e.g. Selected/Unselected), validated as a unit; alternative is passes named `Context_N` inside one technique, which easily carries fallbacks.
- Extensions: preprocessor with include hooks (shared skinning/lighting libraries); variants from `#define`s (rigid vs skinned via macros that expand to nothing, light count); shader inheritance/fallback chain for hardware that fails validation. Modern: permutation caches, reflection-driven binding, specialization constants.
