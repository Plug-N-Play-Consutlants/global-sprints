# Global Sprints v1.0.65 — Nested Task checklist expansion

## Corrected

Checking or unchecking a nested Task previously caused the Story/PBI card to collapse because a successful sprint-registry save redraws the Board and the card renderer unconditionally closed nested Task details. The new Board rendering path captures open nested checklist IDs immediately before replacing existing cards, scoped to the displayed sprint. Newly rendered cards receive the captured expansion state; new cards remain collapsed by default. Explicitly collapsed cards stay closed, including if the user collapses a list while a save is pending. The state is presentation-only and is not written into the shared sprint registry.

## Preserved

The uploaded v1.0.64 is the release baseline. Its grouped-story styling and existing task status persistence, native ADO transitions, parent/child associations, advisory completion indicator, Board scrolling, effort and reporting logic remain unchanged. No additional scopes, third-party dependencies, API calls, persisted schema fields or product features are introduced.

## Verification

The actual deployed Board rendering, card rendering, nested checkbox handler, checklist toggle handler and scroll-capture code were exercised in a mock DOM/registry harness. Tests cover consecutive checks and unchecks, multiple expanded cards, default and explicit collapse, collapse while saving, failure rollback, sprint isolation, readiness indication and scroll restoration. JavaScript syntax, manifests, package integrity and byte-for-byte source rebuild parity were checked. Live ADO acceptance and the historical full regression suite were not run. This is a corrective candidate for installation and live acceptance.
