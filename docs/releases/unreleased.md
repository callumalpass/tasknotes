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

- Added a per-view option to hide the task description indicator in [Task List](https://tasknotes.dev/views/task-list/#task-description-indicator) and [Kanban](https://tasknotes.dev/views/kanban-view/#kanban-specific-options) views. Thanks to @Akilaydin for implementing.

## Changed

- (#2835) [Auto-archive delays](https://tasknotes.dev/features/task-management/#auto-archiving) can now be set to up to one year per status. Thanks to @Alireza-RS for the suggestion.
- Restyled the task modal: field labels sit above their fields, fields that hold several values take a full row, contexts, tags and list fields show their values as removable pills, projects, subtasks, dependencies and attachments each sit in a box whose shaded title line holds their add buttons and item count and folds the list when tapped, subtask and dependency rows carry the same priority bar as task cards in Bases views, and the Details pane can be folded to a rail and resized by dragging its divider. The pane remembers its state on each device. See [Task Management](https://tasknotes.dev/features/task-management/#creating-and-editing-tasks). Thanks to @renatomen for implementing.

## Fixed

- Editing a task property keeps comment lines immediately below the opening YAML fence.
- Weekly grouping formulas in newly generated default `.base` files now use the ISO week year, so a week that spans New Year stays in one group (28 December 2026 to 3 January 2027 is all `2026-W53`). Existing `.base` files are not changed; replace `YYYY-[W]WW` with `GGGG-[W]WW` in their formulas. See [Default Base Templates](https://tasknotes.dev/views/default-base-templates/#grouping-formulas).
- (#2852) The status bar clears a task's timer when rapid status changes complete the task and stop tracking. Thanks to @nnnell for reporting.
- (#2848) The example in the natural language field stays a placeholder when creating tasks on mobile. Thanks to @petial for reporting.
- (Discussion #2837) New tasks created from a Bases view fill in Scheduled or Due when that date is filtered to equal today. Thanks to @Yefrem-K for suggesting this.
- Fixed the task modal's Subtasks list sometimes showing a subtask twice when the list was redrawn while it was still loading. Thanks to @renatomen for implementing.
- Fixed subtask and dependency rows in the task modal hiding their scheduled date when the row was narrow. Dates that do not fit beside the title now move to a line under it. Thanks to @renatomen for implementing.
- (#2812) In embedded Task Lists, Auto layout puts wrapped properties below the title so dates and other properties leave room for the task name. Thanks to @alentangzy-jpg for reporting.
- Compact Kanban cards keep their usual corners on phones and in themes with pill-shaped text fields. Thanks to @renatomen for reporting.
- (#2814) Fixed Kanban columns snapping back to a task when scrolling after an inline edit or modal save. Thanks to @Ender367 for reporting.
- Fixed Kanban cells sharing manual order, task counts or scroll positions when column or swimlane names contain colons. Thanks to @renatomen for the fix.
- (#2822) In Calendar list view, overnight events and timed tasks show their end time on the last day and “All day” on days they cover in full. Thanks to @martin-forge for reporting.
- (#2845) Calendar list view keeps your place when tasks above it are completed or reopened. Unrelated edits reuse unchanged task and note rows. Thanks to @martin-forge for reporting.
- (#2827) Fixed Kanban swimlanes showing through a thin strip above the pinned column headers while scrolling. Thanks to @renatomen for the fix.
- (Discussion #2664) Narrow Agenda cards show the full time range and its badges on a line above attachments and other properties. Thanks to @dh-gh-1 for the suggestion.
- (#2828) Fixed long Kanban swimlanes on phones and tablets cutting off cards past the swimlane height limit. See [Kanban View](https://tasknotes.dev/views/kanban-view/#kanban-specific-options). Thanks to @renatomen for the fix.
- (#2833) TaskNotes now compiles each mdbase validator only when it is first needed, reducing startup time. Thanks to @Alireza-RS for reporting and measuring the slowdown.
- (#2829) Fixed Kanban swimlane cells on phones leaving blank patches below columns with fewer cards. Thanks to @renatomen for the fix.
- (#2237) Fixed jumps in long Kanban columns when scrolling, rescheduling, or moving cards between columns. Thanks to @3zra47 and @mccorkle for reporting.
- (#2830) On phones, collapsed columns on Kanban swimlane boards now show their whole status icon. Tap the header to expand the column. Long-press the icon to move the column or the chevron to open its menu. Thanks to @renatomen for the fix.
