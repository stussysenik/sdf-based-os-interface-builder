## ADDED Requirements

### Requirement: IBM Carbon color theming
The editor chrome SHALL be themed on the IBM Carbon color palette via design tokens, with light and dark modes, such that swapping the theme touches no component code.

#### Scenario: Carbon tokens applied
- **WHEN** the app loads
- **THEN** backgrounds, surfaces, interactive accents, and status colors use IBM Carbon values in both light and dark themes

#### Scenario: Theme switch
- **WHEN** the user toggles light/dark
- **THEN** all chrome recolors via token variables with no layout shift

### Requirement: Silent-luxury, versatile aesthetic
The editor SHALL present a polished, restrained "silent luxury" aesthetic — precise typography, generous spacing, tactile controls, no decorative noise — that is versatile and production-grade rather than experimental-minimal.

#### Scenario: Visual polish bar
- **WHEN** the editor is reviewed against the design language
- **THEN** spacing, type scale, control states (hover/active/focus), and motion are consistent and intentional throughout

### Requirement: Accessibility preserved
The editor SHALL maintain WCAG accessibility: contrast at AA or better, ≥44px interactive targets, full keyboard operability, visible focus, honored `prefers-reduced-motion`, and a Lighthouse accessibility score of 100.

#### Scenario: Accessibility audit
- **WHEN** a Lighthouse accessibility audit is run
- **THEN** the score is 100 and all interactive controls are keyboard-operable with visible focus
