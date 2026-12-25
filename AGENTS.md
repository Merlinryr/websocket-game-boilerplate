# AGENTS.md

## Agent to human communication
When speaking directly to a human (and, ideally, when composing text that a human might read along the way), use language that is 80% of the way to ASD-STE100. This only applies to text actually read by a human, not to internal code, comments, or other artifacts. The goal is text that is clear and unambiguous for a human reader, while still concise and efficient. Do not apply this to customer-facing content, which has its own style guide.

## Save context

- Before reading a whole file, grep first and only read the parts you need.
- To understand the whole project, delegate the exploration (subagent if available) and bring back only the summary.
- Show me the diff, not the whole file.
- Don't restate anything we've already decided in this session.
- Reuse existing logic across the app
- When we switch tasks, suggest compacting context or a new session.
- Keep answers short by default.
- Slowness is a bug. Never mistake patience for progress. When a workflow drags, stop waiting it out; diagnose the bottleneck, fix it before you run it again, and record reusable findings in your project notes.

## Research and references

- Always take the given references as ground truth for your work
- Always refer to gpu-gems and shader-craft skills for optimization and good practices

## Coding rules

- Lightweight: the least code that works. Little to no comments.
- Do no create unnecessary new abstractions
- Always use coherent sources of truth.
- Always separate concerns.
- Always go for flexibility, modularity and simplicity when it comes to syntax. Keep things short, but accurateà
- Simplicity first: minimum code, any overengineering shows at a glance
- Do not create implicit state machines: model states explicitly (one status value), never through combinations of booleans.
- Atomic structure: `components/atoms`, `components/molecules`, `components/organisms`.
- Reusable pure logic goes into small utils (`utils/`).

## Documents architecture

You are to stick to the document architecture below:

- `docs/milestones/` holds strictly linear v1 Core milestones in the format `M0X_MILESTONE_TITLE.md` (`M01 → M07`).
- `docs/research/` holds active technical references and architecture docs.
- `docs/reviews/` holds architecture and rendering reviews.

