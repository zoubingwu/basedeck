# Template Selection

## Content Modeling Rules

- Use `title` for the main headline.
- Use `desc` for one short supporting sentence when it adds context.
- Most visible nodes should have `label`.
- Use `value` only for numeric or directly comparable quantities.
- Put units in `label` or `desc`, not inside `value`.
- Use `icon` when it helps scanning or recognition. Skip icons in dense
  layouts.
- Use `children` for subpoints, hierarchy, or per-side comparison details.
- Prefer 3-7 primary items. If the user gives more than that, group,
  summarize, or switch to a chart, relation, or hierarchy view.
- Do not invent decorative fields just to fill space.
- Keep sibling depth consistent.
- Keep text short. Decorative templates work best with compact labels and
  concise descriptions.

## Visual Quality Heuristics

### Structure Before Decoration

- Pick the correct family before thinking about palette or style.
- If the content has real causality or dependency, do not flatten it into a
  list.
- If the content is mostly categories or highlights, do not force it into a
  chart.

### Keep One Dominant Visual Signal

- A sequence should feel directional.
- A comparison should emphasize the sides being compared.
- A hierarchy should emphasize parent/child relationships.
- A relation map should emphasize links.
- A chart should emphasize numeric change or proportion.

### Match Density to the Template

- Use text-light or node-light templates when labels are long.
- Use card-heavy templates when short descriptions matter.
- Use minimalist variants when the story is analytical or technical.
- Use expressive variants only when the content is short enough to support the
  decoration.

### Use Icons, Descriptions, and Values Intentionally

- `icon` is best for fast scanning and semantic anchoring.
- `desc` is for brief nuance, not paragraphs.
- `value` should carry the main numeric signal. If numbers are secondary, do
  not force them into every node.

### Theme Is an Accent, Not the Plan

- Omit `theme` if the default render is already clear.
- Prefer a 3-color palette with one dominant accent and one supporting accent.
- Add fonts or stylize effects only when they reinforce the requested tone.
- Avoid stacking multiple stylize effects unless the user explicitly wants a
  loud visual.

## Tone Guide

- `*-plain-text` and `*-underline-text`: minimalist, editorial, dense,
  analytical
- `*-simple` and `*-simple-fold`: safe default, utilitarian, good for
  technical or business content
- `*-badge-card`, `*-compact-card`, `*-ribbon-card`: presentation-friendly,
  good for short descriptions
- `*-capsule-item`, `*-rounded-rect-node`, `*-circle-node`: node-based and
  diagram-like
- `*-animated-*`: use only when motion semantics matter
- `*-3d-*`, `*-candy-*`, `*-ribbon-*`, `*-gradient-*`: expressive, best when
  content is short

## Family Guidance

### `list-*`

Use for parallel highlights, feature lists, principles, and short summaries.

Good defaults:

- `list-row-horizontal-icon-arrow`
- `list-column-simple-vertical-arrow`
- `list-column-vertical-icon-arrow`
- `list-grid-badge-card`
- `list-grid-ribbon-card`
- `list-waterfall-compact-card`

### `sequence-*`

Use for strict order, stage progression, time flow, step-by-step instructions,
funnels, and roadmaps.

Good defaults:

- `sequence-ascending-steps`
- `sequence-timeline-simple`
- `sequence-roadmap-vertical-simple`
- `sequence-stairs-front-compact-card`
- `sequence-snake-steps-simple`
- `sequence-funnel-simple`

### `sequence-interaction-*`

Use for multi-actor or multi-system interactions.

Guidance:

- Use 2-5 swimlanes in `sequences`.
- Each lane must have `label`.
- Put actual events inside `children`.
- Use `id` when `relations` need explicit references.
- Use `step` to align events across lanes.

Good defaults:

- `sequence-interaction-default-badge-card`
- `sequence-interaction-default-compact-card`
- `sequence-interaction-default-rounded-rect-node`

### `compare-*`

Use for trade-offs, before/after, option A vs option B, SWOT, and quadrant
analysis.

Binary compare guidance:

- Decide the two sides first.
- Put those two sides in the root `compares` array.
- Put actual metrics or talking points under each side's `children`.
- Keep comparison dimensions parallel when possible.

Good defaults:

- `compare-binary-horizontal-simple-fold`
- `compare-binary-horizontal-badge-card-arrow`
- `compare-binary-horizontal-underline-text-vs`
- `compare-swot`
- `compare-quadrant-quarter-simple-card`

### `hierarchy-*`

Use for org charts, taxonomies, decomposition, parent/child trees, and mind
maps.

Good defaults:

- `hierarchy-tree-curved-line-rounded-rect-node`
- `hierarchy-tree-tech-style-badge-card`
- `hierarchy-mindmap-level-gradient-compact-card`

### `relation-*`

Use for system maps, dependency graphs, service topology, and small causal
graphs.

Good defaults:

- `relation-dagre-flow-tb-simple-circle-node`
- `relation-dagre-flow-tb-badge-card`

### `chart-*`

Use when numeric relationships are the main story.

Good defaults:

- `chart-line-plain-text`
- `chart-bar-plain-text`
- `chart-column-simple`
- `chart-pie-donut-plain-text`
- `chart-pie-compact-card`
- `chart-wordcloud`

## Theme Guidance

### Palette

Use inline palette syntax:
`palette #2563eb #06b6d4 #0f172a`

Useful default moods:

- Technical: `#2563eb #06b6d4 #0f172a`
- Business: `#1d4ed8 #0f766e #f59e0b`
- Editorial: `#ea580c #dc2626 #facc15`
- Product: `#7c3aed #10b981 #f97316`

### Font

Use `theme.base.text.font-family` only when the visual tone needs it.

### Stylize

Use `theme.stylize` sparingly:

- `rough`: informal or workshop tone
- `pattern`: editorial or poster-like separation
- `linear-gradient`: modern accent or directional emphasis
- `radial-gradient`: focal emphasis
