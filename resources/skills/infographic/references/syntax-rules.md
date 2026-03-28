# Syntax Rules

## Exact Structure

- Entry line: `infographic <template-name>`
- Required block: `data`
- Optional block: `theme`
- Indentation: two spaces per level
- Key/value syntax: `key value`
- Arrays: `-` followed by nested keys on following lines

## Core Rules

- The first line must be `infographic <template-name>`.
- Template names appear without quotes.
- Use `data` and optional `theme` blocks.
- `icon` uses icon keywords such as `star fill` or `mingcute/server-line`.
- `value` should be a bare number when possible.
- `palette` uses inline bare values with no commas and no quotes.
- `data` should contain exactly one primary data field that matches the chosen
  template, unless the template explicitly needs extra fields such as
  `relations`.
- Output only Infographic syntax when raw DSL is requested.

## Primary Data Field Mapping

- `list-*` -> `lists`
- `sequence-*` -> `sequences`, optionally `order asc|desc`
- `sequence-interaction-*` -> `sequences` + `relations`
  - `sequences` is the swimlane list
  - each swimlane must include `label`
  - each swimlane `children` list contains node objects
  - every node under `children` must explicitly include `label`
  - nodes may also use `id`, `icon`, `step`, `desc`, and `value`
  - identical `step` values align at the same time layer
- `compare-*` -> `compares`
  - `compare-binary-*` and `compare-hierarchy-left-right-*`
    - `compares` must contain exactly two root nodes
    - each root node represents one side of the comparison
    - each root node should include `children`
    - actual comparison points belong under `children`
    - every item under `children` must include `label`
    - even a single metric still belongs inside one `children` item
  - `compare-swot`
    - `compares` may directly contain multiple root nodes
    - each root node may optionally have `children`
  - `compare-quadrant-*`
    - `compares` directly contains four quadrant root nodes
- `hierarchy-structure` -> `items`
- `hierarchy-*` -> a single `root` with recursive `children`
- `relation-*` -> `nodes` + `relations`
- `chart-*` -> `values`
  - `chart-line-plain-text`, `chart-bar-plain-text`, and
    `chart-column-simple` all use one ordered `values` array
  - each point uses `label` for category and `value` for the number
- Use `items` only as a fallback when the structure is simple or ambiguous

## Theme Rules

- `theme` may include `palette`, `base`, and `stylize`
- Use `theme.base.text.font-family` for global font changes
- Use `theme.stylize` only when it reinforces the requested tone
- If using gradients or patterns, keep labels concise
- In dense layouts, prioritize contrast and spacing over novelty

## Self-Check

- Does the template family match the dominant structure?
- Is there exactly one primary data field for the template family?
- Is the first line `infographic <template-name>`?
- Are indentation and array lines valid?
- Are palette values bare colors with no quotes and no commas?
- For `sequence-interaction-*`, are lane events placed under `children` and
  aligned with `step` when needed?
- For `compare-binary-*` and `compare-hierarchy-left-right-*`, are there
  exactly two root nodes and are actual comparison points inside each side's
  `children`?
- For `compare-quadrant-*`, are there four quadrant root nodes?
- For `chart-line-plain-text`, `chart-bar-plain-text`, and
  `chart-column-simple`, is data placed in a single ordered `values` array?
- Is `theme` helping rather than overpowering the content?
