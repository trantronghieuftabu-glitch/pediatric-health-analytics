---
name: Graduation Admin
description: Balanced healthcare intelligence workspace for pediatric administration.
colors:
  primary: "#007b7c"
  primary-hover: "#006769"
  ground: "#f1f6fc"
  surface: "#ffffff"
  ink: "#142b46"
  muted: "#52677e"
  border: "#dce6f0"
  mint: "#d9f3f1"
  soft: "#edf6fa"
  input: "#f8fbfe"
typography:
  title: {fontFamily: '"Graduation Admin", "Segoe UI", sans-serif', fontSize: "24px", fontWeight: 600, lineHeight: 1.35, letterSpacing: "-0.025em"}
  section: {fontSize: "18px", fontWeight: 600, lineHeight: 1.45}
  card: {fontSize: "15px", fontWeight: 600, lineHeight: 1.45}
  body: {fontFamily: '"Graduation Admin", "Segoe UI", sans-serif', fontSize: "14px", fontWeight: 400, lineHeight: 1.6}
  control: {fontSize: "14px", fontWeight: 500, lineHeight: 1.45}
  caption: {fontSize: "13px", fontWeight: 400, lineHeight: 1.65}
  metadata: {fontSize: "12px", lineHeight: 1.6}
  kpi: {fontSize: "30px", fontWeight: 600, lineHeight: 1.3, letterSpacing: "-0.02em"}
rounded: {control: "8px", panel: "16px", dialog: "16px"}
spacing: {field: "6px", form: "16px", workspace: "20px", panel: "22px"}
components:
  button-primary: {backgroundColor: "{colors.primary}", textColor: "{colors.surface}", rounded: "{rounded.control}", typography: "{typography.control}", padding: "8px 16px"}
  button-primary-hover: {backgroundColor: "{colors.primary-hover}"}
  button-secondary: {backgroundColor: "{colors.surface}", textColor: "{colors.ink}", rounded: "{rounded.control}", padding: "8px 12px"}
  input: {backgroundColor: "{colors.input}", textColor: "{colors.ink}", rounded: "{rounded.control}", padding: "8px 12px"}
  nav-selected: {backgroundColor: "{colors.mint}", textColor: "{colors.primary-hover}", rounded: "{rounded.control}", padding: "9px 10px"}
  panel: {backgroundColor: "{colors.surface}", textColor: "{colors.ink}", rounded: "{rounded.panel}", padding: "22px"}
---
# Design System: Graduation Admin

## Direction and evidence
Operate mode: a balanced, data-led healthcare workspace. Healthcare Light is the everyday default; Ocean Healthcare follows the approved visual direction in `docs/design_references/Graduation_Ocean_Healthcare_UI_References/`: all three images have been inspected. They are mockups, never sources for statistics, ICD choices, branding or navigation.

The implementation is in the official frontend. Browser access was unavailable during this change: **BROWSER NOT VERIFIED**. Tests and source checks do not certify rendered appearance, responsive layout or computed contrast.

## Shared themes
`theme/themes.ts` owns five complete token sets. `AdminThemeProvider` scopes them to `.mc-workspace`; nothing is written to html/body, Parent or Login.

- **Healthcare Light (default):** white rail, slate/navy text, pale teal selection, cool light canvas and colorful charts.
- **Ocean Healthcare:** navy/teal rail, cool light canvas, white surfaces, teal primary and teal/indigo/amber/cyan chart palette.
- **Clinical Minimal:** white rail, restrained slate accents, minimal elevation, chart motion disabled.
- **Aurora Future:** indigo/violet rail, light lavender canvas, cyan contrasts and subtle depth.
- **Midnight Intelligence:** dark canvas, raised dark surfaces and inputs, light foreground/semantic/chart colors. Dropdowns, tooltips, tables, native dialogs and the mobile rail inherit the same tokens and dark color scheme.

The existing Appearance control opens a right-hand native dialog drawer. Each preview is drawn from the actual theme palette, not a product screenshot. Applying a theme updates CSS variables without remounting the screen, clearing saved filters or reloading data. The drawer remains open for comparison, closes on Escape/backdrop/close button, and restores focus. Preferences are stored under a user-specific localStorage key; an old device-wide key is kept but is not proof of a choice for a signed-in account. Defaults are never written automatically: an absent account choice uses Healthcare Light, while existing account-specific Ocean or other choices are retained. No API response is stored.

Keep warning/error/missing and contribution polarity meaningful. Dark mode uses readable variants of semantic colors rather than blindly reusing light-mode ink. Reduced-motion preferences override chart and UI transitions. Mathematical tests cover primary text, muted text, inputs and primary/active controls; they are not a full browser accessibility audit.

## Typography and density
Keep the local licensed Be Vietnam Pro files behind the `Graduation Admin` alias. Body 14px/400, controls 14px/400-500, card titles 15px/600, page title 24px/600 and metric values about 28px/600. Use tabular numbers, neutral ink, wrapping for disease names and compact helper text. Do not introduce a second font service.

The existing desktop rail, collapse control, complete navigation and mobile menu remain. Header height is compact (72px desktop). Content keeps 20px gaps, 22px panel padding, 16px panel radii and restrained token-driven shadows. Controls are about 40px high, with visible labels and focus states.

## Analytics composition
All twelve screens retain their API routes, freshness, permissions and screen-state restoration. Filters and refresh actions are compact; the existing screen reset is reused. Summary cards use actual values from their stated scope. A Top-N sum is labelled as displayed groups, never as a hospital-wide total. Missing counts stay unspecified. Group APIs without source-period metadata must not acquire invented coverage metrics.

Specific disease screens open directly in a dynamic Top-5 overview when no ICD is selected. The server ranks exact main ICDs by filtered encounters, with binary ICD ordering for ties; the same scope returns the same set across all six views. Three summaries separate Top-5 encounters, displayed/available ICDs and ALL encounters in the filtered scope. Selected mode retains exact choices and source-period coverage; clearing choices returns to overview without dropping the other filters. ICD selections live in the authenticated React workspace RAM, separately for each disease screen. Reloading or starting a new login session returns to overview. Only the other filters remain in browser storage and page URLs; legacy stored/URL code lists are ignored and removed without deleting unrelated preferences. The main chart takes full width for one ICD. A companion ICD composition is shown only for a multi-code seasonal/trend comparison with a reconciled denominator. Legends, expansion and complete searchable/exportable tables remain available below.

- **Season:** stacked ICD columns grouped by year/recorded season; ICD identifies color, rainy-season texture is secondary. Comparison palette collisions are resolved independently of series order; the same comparison uses the same palette on each view and theme. Unknown years/seasons and absent cells remain explicit. Coverage is based on source periods in the active filter, never only positive disease months.
- **Age:** rounded columns in chronological age order, with unspecified age last.
- **Month:** calendar heatmap with missing-source hatching and separate observed zeroes. Dark mode retains distinct intensity levels.
- **Gender:** single-ICD donut with exact raw counts; multiple ICDs use 100% columns with each ICD's own denominator. Unknown categories remain included. Withhold proportions if row totals do not reconcile.
- **Trend:** bounded monotone area-lines, restrained gradients, primary-series emphasis, peak annotation from observed values, gaps for missing months. No invented intermediate peaks or probability labels.
- **Area:** treemap plus scrollable complete province list and full detail table, including unspecified codes and recorded name variants. No synthetic map or discarded small provinces.

Existing group-chart view choices remain. Shared summary/refresh presentation, typography, surfaces, chart palettes and tables align them with the six specific-disease screens. Retain all alternate views and analytical distinctions.

## Responsive and safety
Summary cards stack on narrow screens; filters wrap; comparison panels stack when needed. Categorical charts and calendar tables scroll within bounded containers. Long ICD/disease labels keep their full names in tooltips and detail tables.

Reuse Recharts, Card, Plot, RecordGrid, ChartDataDetails, existing filters and screen state. No new chart dependency, fabricated data, response cache, SQL write or Parent change belongs in the UI. The disease Analytics backend supports the optional-code overview additively and reduces duplicate normalized names before metadata aggregation; it does not change schema, classification or encounter counts. Keep scientific/data-quality warnings; remove redundant prose from the primary reading surface.
