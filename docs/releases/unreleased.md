# TaskNotes - Unreleased

<!--

**Added** for new features.
**Changed** for changes in existing functionality.
**Deprecated** for soon-to-be removed features.
**Removed** for now removed features.
**Fixed** for any bug fixes.
**Security** in case of vulnerabilities.

Always acknowledge contributors and those who report issues.

Example:

```
## Fixed

- (#768) Fixed calendar view appearing empty in week and day views due to invalid time configuration values
  - Added time validation in settings UI with proper error messages and debouncing
  - Prevents "Cannot read properties of null (reading 'years')" error from FullCalendar
  - Thanks to @userhandle for reporting and help debugging
```

When a change has user-facing documentation, include a canonical tasknotes.dev link:

```
## Added

- Added materialized occurrence notes for recurring tasks. See [Recurring Tasks](https://tasknotes.dev/features/recurring-tasks/#materialized-occurrence-notes) for setup and calendar behavior.
```

-->

## Added

- (#2776) Added a colour property for Bases Calendar events built from note properties, plus a `data-file-path` attribute for CSS snippets. See [Property-based event colours](https://tasknotes.dev/views/calendar-views/#property-based-event-colours). Thanks to @Joost-Maker for the suggestion.

## Fixed

- (#2764) Fixed task link overlays collapsing their table column width to a narrow sliver inside Dataview and Markdown table cells. Inline task cards inside table cells now size to their natural width so titles stay readable. Thanks to @navesecurity for reporting.
- (#2766) Fixed custom date property inputs in the Create and Edit task modals having their calendar icon overlap the date value. Thanks to @minchinweb for reporting.
- (#2768) Fixed clicking a context on a task card opening a `tag:` search instead of searching the configured contexts frontmatter property (`[contexts:value]`, respecting custom field mappings and quoting values with spaces or special characters). Thanks to @Arachnidai for reporting.
- (#2772) Fixed letter keyboard shortcuts in task context menus, Task List, Kanban, Calendar, Mini Calendar, selection, and undo stopping when using a non-Latin keyboard layout (such as Cyrillic). Letter shortcuts now fall back to the physical key code when `event.key` is non-ASCII while keeping Latin layouts (including Dvorak, AZERTY, and QWERTZ) unchanged. Thanks to @Arachnidai for reporting.
- (#2774) Fixed API events from overlapping writes carrying the wrong mutation context. Overlapping writes now remove their own context entries by identity, dependent task update events explicitly carry the originating write's context instead of reading the shared context stack, and unattributed events carry no context. Thanks to @renatomen for reporting.
- (#2700) Create or open task now shows a recurring task’s saved series status, including custom completed statuses and their colours. Thanks to @chmac for reporting.
- (#2696) Fixed task links in notes switching to the stacked phone layout (title, then a row of buttons and properties) on iPad, and in narrow panes on desktop. Each task link now stays on one row there, as in a wide note; in a narrow desktop pane, properties that do not fit go into the "+N" count. The stacked layout is kept on phones and in very narrow panes on a tablet. Thanks to @BrucePlumb for reporting.
- (#2782) Fixed tasks without a scheduled or due date keeping two empty date columns at the end of their row in a wide Task List that shows dates. The gap left the task's other properties, such as projects, so little room that they wrapped onto several lines; in the relationships section at the bottom of a task note, task titles were squeezed to a few letters per line. Empty date columns are now kept only on rows that show a date, so the dates still line up. Thanks to @minchinweb for reporting.
- (#2785) Fixed Create Task modal NLP autocomplete menus (`+`, `@`, `*`) being positioned off-screen when another plugin (such as LanguageTool Integration) registers a global CodeMirror `tooltips({ tooltipSpace })` extension that constrains tooltips to the compact editor element. Thanks to @jadaCamp for reporting.
