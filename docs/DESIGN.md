# Rollinit — visual and interaction direction

The owner deliberately chose not to commission detailed mockups. Use a familiar fantasy/tabletop visual language appropriate to D&D with an original, modern application interface. No exact copy of D&D Beyond or another proprietary product design. Functionality first; fantasy second.

## Design tokens (starting direction)

Dark default, warm and low-glare at a gaming table. These colors are initial design guidance; refine contrast and state colors when implementing.

| Token | Value / direction | Usage |
|---|---|---|
| Canvas | #191715 | Warm charcoal base |
| Surface | #292520 | Workspace/card backgrounds |
| Raised surface | #332D27 | Selected/hover/modal surfaces |
| Border | #4A433A | Subtle separators |
| Primary accent | #982F35 | Crimson primary actions, selection emphasis |
| Accent hover | #B4434A | Interactive crimson hover/focus, adjust for contrast |
| Highlight | #C4A36C | Muted gold decorative/important emphasis |
| Text | #EEE4D0 | Parchment high-contrast text |
| Muted text | #B9AA96 | Supporting labels, meaningful secondary copy |
| Success | muted green with sufficient contrast | Ready/success/active availability |
| Attention | amber with sufficient contrast | Pending or caution |
| Critical | saturated but accessible red with icon/text | Immediate decisions/destruction |

Never rely on color alone (labels and icons for selected/current/dead/pending/available). Check WCAG contrast and actual laptop/tablet readability: dark text on pale surfaces, light text on dark, accessible focus outlines; don't use low-contrast crimson text. Use semantic tokens rather than hardcoded per-screen colors. Reserve destructive controls for explicit actions; crimson primary is not the sole danger cue. No mandatory theme switch; dark-first; light mode not in scope.

- Headings: understated fantasy-inspired serif, e.g. locally available Georgia or a licensed self-hosted serif chosen during foundation; no ornate display font for numeric or mechanical data. Body/UI: highly legible sans-serif/system stack, tabular figures for initiative/damage/timer. Avoid network-dependent external fonts while playing.
- Base font roughly 15–16px desktop; clear 14–16px mechanics and 12–14px secondary labels where legible. Don't shrink everything to fit. Prominent active turn, HP, damage, DC values; clear high-contrast button labels.
- Spacing: consistent 4px increment; typically 8/12/16/24px. Compact but breathable dense console. Modest radius (6–10px), subtle border, minimal shadow. No excessive pill badges, decorative textures, parchment-paper panels, illustrations occupying gameplay space, decorative numbering or filler text.
- Iconography: sparing Lucide icons with labels/tooltips as needed. Use original UI; no existing brand artwork, official emblems, proprietary D&D illustration or imitation interface. Creature source reference images only if privately supplied as useful prep material.
- Use semantic controls, keyboard shortcuts and real accessibility, visible focus; no hidden hover-only important functionality on touch. Buttons comfortably tappable on tablet/mobile (aim ~44px touch targets where practical). Inputs with labels, inline validation, disabled/loading states. Reduced motion respected; no animated attention distractions.

## Shell and navigation

DM app global hamburger opens off-canvas menu (Encounters, Creature Library, Party/Roster, Settings/backup). Keep live combat uncomplicated. Player views are scoped to current encounter (join/lobby/live/completed), not a persistent feature-rich portal. DM sign-in/actor role clear; no public marketing homepage. Show connectivity/recovery status when meaningful.

### Preparation

- Creature library: searchable list, Add New menu with Import JSON and AI Importer, plain source/summary display. Successful import takes directly to saved record or returns to encounter builder; edit/inspect remains optional. Fields organized into relevant sections and compact preview. Import error details actionable, not full developer stack traces.
- Encounter list: prepared/lobby/active plus temporary completed section, easy start/edit/delete/duplicate and resume. Main builder two columns: left roster and creature library selection, right chosen characters and grouped/individual creatures; quantity and conditional grouping control inline; optional customization collapses. Default no excessive nesting. Save prominent, draft unchanged when importing new creature.
- Initiative collection: DM list with values/status and editable fields, QR/code for players. Player sees only own initiative entry and waiting status. Begin Combat distinct.

## Live DM console — two regions only

Desktop/tablet landscape primary. Grid layout with left sidebar roughly 25–30% width (min useful width ~220px, adapt to viewport) and main workspace remaining ~70–75%; no third persistent column. Fill viewport sensibly; sidebar initiative independently scrolls, Next Turn remains accessible at bottom. Header contains encounter name/round, menu, connection state and separate Overrides entry.

**Initiative sidebar**
- Prioritize active and genuine next; row selection/inspection visibly distinct from active turn. For DM creature rows show true name, public nickname (secondary), health glance, and relevant limited status indicators. Group row has shared initiative and nested instance targets/HP. Defeated entries grey/struck and skipped, but readable; hidden creatures privately marked.
- Clicking row never silently advances initiative. Next Turn clearly labeled; double submissions handled by engine. Keyboard shortcut hint optional, not noisy.

**Main workspace**
- Stats | Damage tabs at top. Damage tab only lights/badges for unresolved items; routine damage updates state silently.
- Stats: Offense / Defense / Full segmented mode. Creature header shows essentials; view chooses information hierarchy. Offense: group titles describe tactical use (“Clustered enemies”, “Single target”, “Reposition”), compact ability cards name, raw mechanics, action type, availability; separate affordances for expanding description and marking spent/used. Include relevant notes/synergies in context, not novel-length cards.
- Defense: AC, saves, resistances/immunities/vulnerabilities, reactions and off-turn abilities, costs/availability. Full contains original stat block and reference-only items, readable scrolling. PCs do not have stats view.
- Damage: pending cards first, then chronological private transactions; raw typed components, adjusted effective amount, DM choices, time/source, resolution. One obvious decision with safe custom fallback; routine events not presented as warnings.
- Prompts: silent for ordinary updates, attention badge/context for potential opportunities, immediate modal only for actual urgent decision. Consolidate multiple pending prompts into ordered list. Dismissible or explicit defer where applicable; no forgotten unresolved state. End-turn prompt only for meaningful unused options. Keep previous view when closing.
- Overrides: separate header-accessed tab/drawer/workspace that does not permanently occupy space. Group rare adjustments by initiative, creature, HP/damage, resources, lifecycle. Confirm destructive/irreversible actions; don't hide common next/mark-used/resolve operations behind this screen. Return to prior combat inspection.

## Player experience — calm, table-focused

Desktop/tablet-first composition: left initiative list; selected enemy details and shared intelligence in spacious main area; easily accessible Log Damage form/sheet and My Notes. No persistent general chat. Responsive placement can use tabs or drawer on narrow portrait screens; don't constrain desktop to a phone design. Player uses keyboard and touch equally.

- Primary status current turn/on-deck/private elapsed time; no countdown, red flash, sound, urgency ranking. End Turn only active; clear status during between-turn interlude.
- First round progressively reveals initiative; no ghost placeholders for individual hidden monsters. Keep damage accessible for currently public targets. Full collaborative intel unlocked round 2. Unknown player guesses distinctly labeled, never official DM info.
- Enemy detail: editable shared public nickname, confirmed damage taken, facts guessed by players, state toggles and creature journal. Attributed nickname history. Make damage cart fast for one hit, additive components for multiple types; large numeric field and damage type picker/chips, separate hit boundary. Provide neutral pending/confirmed/retry feedback. No explanation of secret modifiers.
- Private notes easy text area; low-friction personal preparation, not a character sheet.
- Suggestions non-blocking dismissible card at recipient's turn start, not another notification system. No full-screen forced attention.
- Optional victory recap short and humorous, prominent title (“YOU WON!!!!! …again…”), readable derived stats and Make Your Mark if awarded. No elaborate achievement design, no mandatory stats where data missing, no live ranking.

## Responsive and verification requirements

Check representative large desktop, MacBook-scale viewport (~1280×800 CSS px), tablet landscape/portrait and narrow mobile. Core live controls visible without endless horizontal scrolling. Initiative and right content scroll gracefully, important modal/footer controls never clipped; use responsive reflow rather than squeezing three columns. Dense stat block may scroll vertically; full text readable. Use meaningful headings, semantic/accessible dialogs, labels, keyboard flow, tested focus return. Verify actual browser screenshots for each critical state (prep, lobby, DM offense/defense/damage/overrides, player first-round/later/active/cart, pending prompts, recap, offline/reconnect). Avoid pixel-polish rabbit holes before core functionality passes.
