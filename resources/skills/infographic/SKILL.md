---
name: infographic
description: Generate AntV Infographic outputs. Use when a chart, diagram, process, comparison, hierarchy, relation map, or visual summary would communicate better than plain text. Select templates, structure data, style the output, and prepare syntax for `present_infographic`.
---

# Infographic Creator

## Overview

Generate AntV Infographic DSL for BaseDeck. Keep this file lean and load only
the reference files needed for the current visual.

## Workflow

1. Decide whether a visual will improve understanding.
2. Read `references/workflow.md` for BaseDeck-specific behavior.
3. Read `references/template-selection.md` to choose the right structure and
   visual direction.
4. Read `references/syntax-rules.md` before writing DSL.
5. Read `references/template-catalog.md` only when you need exact template
   names.
6. Read `references/examples.md` only when a concrete pattern would help.
7. Prefer calling `present_infographic` with:
   - `syntax`: the generated Infographic DSL
   - `reason`: a short explanation of why the visual helps
8. Do not show raw DSL unless the user explicitly asks for it or the tool is
   unavailable or fails.
9. Respect the user's language inside the infographic text.

## Output Constraints

- When returning raw syntax, output a single `plain` code block and nothing
  else.
- The first line must be `infographic <template-name>`.
- Use two-space indentation.
- Keep data fields matched to the chosen template family.
- `compare-binary-*` and `compare-hierarchy-left-right-*` must have exactly
  two root nodes, with actual comparison points inside each side's
  `children`.
- `compare-swot` and `compare-quadrant-*` follow their own root-node rules and
  must not be forced into a binary shape.
