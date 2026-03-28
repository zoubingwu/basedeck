# Examples

## List

```infographic
infographic list-grid-badge-card
data
  title Feature Highlights
  desc Quick overview of the release
  lists
    - label Fast Setup
      desc Finish onboarding in minutes
      icon flash fast
    - label Secure Sharing
      desc Permission-aware by default
      icon shield check
    - label Live Sync
      desc Updates appear instantly
      icon refresh 2
theme
  palette #2563eb #06b6d4 #0f172a
```

## Sequence

```infographic
infographic sequence-ascending-steps
data
  title Release Flow
  sequences
    - label Confirm Scope
    - label Implement Changes
    - label Validate Build
    - label Ship Release
  order asc
theme
  palette #1d4ed8 #0f766e #f59e0b
```

## Sequence Interaction

```infographic
infographic sequence-interaction-default-rounded-rect-node
data
  title Login Validation Flow
  sequences
    - label User
      children
        - label Submit Login
          id user-login
          step 0
        - label Receive Result
          id user-result
          step 2
    - label Server
      children
        - label Validate Credentials
          id server-verify
          step 1
        - label Return Result
          id server-return
          step 2
  relations
    user-login - Send credentials -> server-verify
    server-verify - Build result -> server-return
    server-return - Return result -> user-result
theme
  palette #2563eb #0ea5e9 #111827
```

## Binary Compare

```infographic
infographic compare-binary-horizontal-simple-fold
data
  title Managed vs Self-Hosted
  compares
    - label Managed
      children
        - label Faster onboarding
          desc Minimal setup work
        - label Higher subscription cost
          desc Ongoing vendor fee
    - label Self-Hosted
      children
        - label Lower direct license cost
          desc More infra ownership
        - label Higher maintenance load
          desc Upgrades and monitoring
theme
  palette #0f766e #2563eb #f59e0b
```

## Hierarchy

```infographic
infographic hierarchy-tree-curved-line-rounded-rect-node
data
  title Product Organization
  root
    label Platform
    children
      - label Data
      - label Workflow
      - label AI
theme
  palette #7c3aed #10b981 #f97316
```

## Relation

```infographic
infographic relation-dagre-flow-tb-simple-circle-node
data
  title Service Topology
  nodes
    - id app
      label App
    - id api
      label API
    - id db
      label DB
  relations
    app - calls -> api
    api - reads and writes -> db
theme
  palette #2563eb #06b6d4 #0f172a
```

## Chart

```infographic
infographic chart-line-plain-text
data
  title Weekly Accuracy Trend
  desc Week 4 shows the largest gain
  values
    - label Week 1
      value 86.5
    - label Week 2
      value 87.3
    - label Week 3
      value 89.1
    - label Week 4
      value 91.2
theme
  palette #4f46e5 #db2777 #14b8a6
```
