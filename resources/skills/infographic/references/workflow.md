# Workflow

## BaseDeck Behavior

- Prefer the `present_infographic` tool when it is available.
- Put the full DSL in `syntax`.
- Put a short user-facing explanation of why the visual helps in `reason`.
- Do not show raw DSL unless the user explicitly asks for it or the tool is
  unavailable or fails.
- Respect the user's language inside the infographic text.
- Ignore the upstream HTML export workflow. BaseDeck renders the infographic
  in-app.

## Mental Model

`Infographic = Information Structure + Visual Expression`

Choose the structure first. Then choose the template and theme that reinforce
that structure.

## End-to-End Flow

1. Identify the dominant communication goal:
   - sequence
   - comparison
   - hierarchy
   - relation
   - quantitative trend or share
   - short visual summary
2. Reduce the content to the smallest clear data shape.
3. Pick the template family that matches the structure.
4. Pick the specific template variant that matches the tone and density.
5. Add `theme` only when it improves clarity or matches an explicit style
   request.
6. Validate the syntax.
7. Present through `present_infographic`.
