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

- (#2795) Fixed the Kanban Compact layout on desktop so cards use tighter padding, smaller text, and smaller status and priority controls. Thanks to @Oneiran for reporting.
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

- (#2776) Property-based events in the Bases Calendar now have a `data-file-path` attribute with their note's path, so CSS snippets can colour them by folder or note. See [Property-based event colours](https://tasknotes.dev/views/calendar-views/#property-based-event-colours). Thanks to @Joost-Maker for the suggestion.
- (#2729) Added a [Property layout](https://tasknotes.dev/views/task-list/#property-layout) option to the Task List view so properties can stay below or beside the title at any pane width. Thanks to @Glint-Eye for the suggestion.
- (#2778) Added a **Disable automatic export on mobile** setting under Automatic ICS export, so a vault whose TaskNotes settings are shared between desktop and mobile can write the ICS file from desktop only. **Export now** still works on mobile. See [Integrations settings](https://tasknotes.dev/settings/integrations/#automatic-ics-export). Thanks to @kgadek for reporting and implementing.
- (#2801) Added **Collapse all columns**, **Expand all columns**, and **Collapse other columns** to the Kanban view. Right-click a column's collapse button, or tap and hold it on a touch screen. See [Collapsing Columns](https://tasknotes.dev/views/kanban-view/#collapsing-columns). Thanks to @renatomen for implementing.
- Clicking a time entry block in the Bases Calendar, or choosing **Time tracking > Edit time entries** from its right-click menu, now opens the time entries modal scrolled to that entry and highlights it, instead of at the newest entry. See [Editing Time Entries](https://tasknotes.dev/views/calendar-views/#editing-time-entries). Thanks to @renatomen for implementing.

## Fixed

- Fixed dragging or resizing a time entry in the Bases Calendar changing a different entry of the same task when an earlier time entry in its note has a date that cannot be read. Thanks to @renatomen for reporting.
- Fixed Tab in the task modal's Details editor moving focus to the next field when the cursor is on a bulleted, numbered or checklist line. Tab and Shift+Tab now indent and outdent the list item, as in a note; on other lines Tab still follows the **Tab moves focus in details editor** setting. Thanks to @renatomen for reporting.
- (#2659) Fixed Create Task opening expanded and ignoring natural-language input when another plugin overrides editor autocomplete. Thanks to @wealthychef1 for reporting.
- (#2782) Fixed tasks without a scheduled or due date keeping two empty date columns at the end of their row in a wide Task List that shows dates. The gap left the task's other properties, such as projects, so little room that they wrapped onto several lines; in the relationships section at the bottom of a task note, task titles were squeezed to a few letters per line. Empty date columns are now kept only on rows that show a date, so the dates still line up. Thanks to @minchinweb for reporting.
- (#2785) Fixed Create Task modal NLP autocomplete menus (`+`, `@`, `*`) being positioned off-screen when another plugin (such as LanguageTool Integration) registers a global CodeMirror `tooltips({ tooltipSpace })` extension that constrains tooltips to the compact editor element. Thanks to @jadaCamp for reporting.
- (#2771) Fixed left subtask chevron and Kanban status-column layout issues: in the Task List view, the left subtask chevron and reorder drag handle now sit side by side without overlapping; in Kanban, left chevrons stay inside cards that have subtasks; and with "Show status icon in column header only" enabled, Kanban cards no longer reserve an empty status column on the left when priority is visible. Thanks to @Arachnidai for reporting.
- (#2345) Fixed overlapping auto-archive queue updates on one device dropping pending archives or undoing cancellations. Thanks to @johannes-kaindl for reporting.
- (#2791) The Blocking pill now expands and collapses the inline list of dependent tasks in Task List and Kanban. Thanks to @Vigilans for reporting.
- (#2797) Fixed cramped Kanban card properties and checklist counts by letting metadata wrap across the available width, including on expanded subtasks. Thanks to @Oneiran for reporting.
- (#2802) Fixed submenus inside nested task menus, such as **Organization › Dependencies**, so hovering a sibling item opens its own list instead of leaving the first one open. Thanks to @renatomen for implementing.
- (#2807) Fixed dependent `task.updated` API events losing the originating write's mutation context (`context` and `correlationId`) because `TaskNotesAPI` was initialized during plugin startup before `plugin.emitter` was assigned. Thanks to @renatomen for reporting.
