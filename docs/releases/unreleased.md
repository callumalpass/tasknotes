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

- Added a per-view option to hide the task description indicator in [Task List](https://tasknotes.dev/views/task-list/#task-description-indicator) and [Kanban](https://tasknotes.dev/views/kanban-view/#kanban-specific-options) views. Thanks to @Akilaydin for implementing.
- Added materialized occurrence notes for recurring tasks. See [Recurring Tasks](https://tasknotes.dev/features/recurring-tasks/#materialized-occurrence-notes) for setup and calendar behavior.
```

-->

## Added

- (#2776) Property-based events in the Bases Calendar now have a `data-file-path` attribute with their note's path, so CSS snippets can colour them by folder or note. See [Property-based event colours](https://tasknotes.dev/views/calendar-views/#property-based-event-colours). Thanks to @Joost-Maker for the suggestion.
- (#2729) Added a [Property layout](https://tasknotes.dev/views/task-list/#property-layout) option to the Task List view so properties can stay below or beside the title at any pane width. Thanks to @Glint-Eye for the suggestion.
- (#2778) Added a **Disable automatic export on mobile** setting under Automatic ICS export, so a vault whose TaskNotes settings are shared between desktop and mobile can write the ICS file from desktop only. **Export now** still works on mobile. See [Integrations settings](https://tasknotes.dev/settings/integrations/#automatic-ics-export). Thanks to @kgadek for reporting and implementing.

## Fixed

- (#2659) Fixed Create Task opening expanded and ignoring natural-language input when another plugin overrides editor autocomplete. Thanks to @wealthychef1 for reporting.
- (#2785) Fixed Create Task modal NLP autocomplete menus (`+`, `@`, `*`) being positioned off-screen when another plugin (such as LanguageTool Integration) registers a global CodeMirror `tooltips({ tooltipSpace })` extension that constrains tooltips to the compact editor element. Thanks to @jadaCamp for reporting.
- (#2771) Fixed left subtask chevron and Kanban status-column layout issues: in the Task List view, the left subtask chevron and reorder drag handle now sit side by side without overlapping; in Kanban, left chevrons stay inside cards that have subtasks; and with "Show status icon in column header only" enabled, Kanban cards no longer reserve an empty status column on the left when priority is visible. Thanks to @Arachnidai for reporting.
