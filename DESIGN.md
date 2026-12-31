# Smart Billing — Design System Specification

## Direction
- **Product:** Smart Billing (GST-compliant retail & wholesale billing, inventory control, customer ledger, and tax analytics for SMEs).
- **Character:** Authoritative, warm, tactile, trustworthy, built for fast keyboard-driven checkout and audit clarity.
- **World:** Fine treasury paper, forest ledger cloth, brushed bronze hardware, charcoal ink typography, and refined silver rules.
- **Moments:** Split-screen POS workspace with live paper invoice preview, interactive daily/monthly revenue comparisons, and typeset A4 tax invoices.
- **Signature:** Monospace tabular figures (`JetBrains Mono`) aligned cleanly in financial columns alongside crisp serif editorial headers (`Newsreader`), warm `Source Sans 3` UI typography, and forest-green primary controls.

## Color Tokens (Warm Ivory & Forest Charcoal)
| Role | Token | Hex / Value | Usage |
| --- | --- | --- | --- |
| Page Canvas | `--bg-canvas` | `#F7F4EE` | Warm ivory main viewport background |
| Primary Surface | `--bg-surface` | `#FFFFFF` | Paper ledger cards, billing sheet, modals |
| Sand Surface | `--bg-raised` | `#EFEAE0` | Sand beige inputs, table headers, summary trays |
| Sunken Stone | `--bg-sunken` | `#E6DFD1` | Subtle recessed dividers and secondary fills |
| Primary Ink | `--text-primary` | `#1C201E` | Headings, ledger figures, high-contrast copy |
| Secondary Ink | `--text-secondary` | `#4B524D` | Labels, descriptions, table headers |
| Muted Ink | `--text-muted` | `#636A64` | Captions, metadata, placeholders |
| Primary Accent | `--accent` | `#1B4332` | Deep forest green primary CTAs, active nav, authoritative badges |
| Accent Hover | `--accent-hover` | `#143326` | Deepened forest state on hover |
| Metallic Accent | `--bronze` | `#734E1C` | Muted bronze metallic highlights, invoice stamps, secondary indicators |
| Bronze Surface | `--bronze-soft` | `#B4843E` | Chart accents and subtle metallic borders |
| Silver Hairline | `--border-subtle` | `rgba(28, 32, 30, 0.10)` | Refined silver-slate 1px dividers |
| Strong Hairline | `--border-strong` | `rgba(28, 32, 30, 0.20)` | Interactive hover borders & paper outlines |
| Positive | `--status-positive` | `#1F6E4A` | Growth deltas, settled payments, healthy stock |
| Warning | `--status-warning` | `#7A4D0D` | Pending credit, low-stock notices |
| Danger | `--status-danger` | `#A82E2E` | Out-of-stock alerts, void/delete actions |

## Typography (Differentiated From Other Suite Products)
- **Display / Invoice Masthead:** `Newsreader` serif (`500`, `600`, `700`) for ledger/hero headings and printed A4 tax invoice mastheads.
- **Interface Family:** `Source Sans 3` (`400`, `500`, `600`, `700`) for refined commercial clarity (decoupled from `Plus Jakarta Sans` used elsewhere).
- **Numeric / Ledger Family:** `JetBrains Mono` (`400`, `500`, `600`) with `font-variant-numeric: tabular-nums` for currency values, SKU, HSN, GSTIN, and invoice numbers (decoupled from `IBM Plex Mono`).

## Layout, Materials & Motion
- **Materials:** Layered ivory/vellum cards (`--shadow-card`), subtle paper sheen border highlights, crisp `6px` (`--radius-sm`), `10px` (`--radius-md`), and `14px` (`--radius-lg`) radii.
- **Device Shell:**
  - Desktop (`>= 992px`): Persistent `248px` Warm Sand/Ivory workspace sidebar + fluid max-width workspace (`1360px`).
  - Tablet (`768px–991px`): Compact `56px` top bar with slide-over drawer + responsive 2-col grids.
  - Mobile (`< 768px`): Compact top bar, 5-tab fixed bottom bar with safe-area padding + stacked card tables.
- **Motion:** Tactile micro-feedback (`180ms cubic-bezier(0.22, 1, 0.36, 1)`), subtle press scale (`0.985`), smooth animated numeric totals, and reduced-motion compliance (`prefers-reduced-motion`).
