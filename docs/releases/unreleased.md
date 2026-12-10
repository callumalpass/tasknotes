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

## Changed

- Restyled the task modal: field labels sit above their fields, fields that hold several values take a full row, contexts, tags and list fields show their values as removable pills, projects, subtasks, dependencies and attachments each sit in a box whose shaded title line holds their add buttons and item count and folds the list when tapped, subtask and dependency rows carry the same priority bar as task cards in Bases views, and the Details pane can be folded to a rail and resized by dragging its divider. The pane remembers its state on each device. See [Task Management](https://tasknotes.dev/features/task-management/#creating-and-editing-tasks). Thanks to @renatomen for implementing.

## Fixed

- Fixed the task modal's Subtasks list sometimes showing a subtask twice when the list was redrawn while it was still loading. Thanks to @renatomen for implementing.
- Fixed subtask and dependency rows in the task modal hiding their scheduled date when the row was narrow. Dates that do not fit beside the title now move to a line under it. Thanks to @renatomen for implementing.
- (#2812) In embedded Task Lists, Auto layout puts wrapped properties below the title so dates and other properties leave room for the task name. Thanks to @alentangzy-jpg for reporting.
- (#2814) Fixed Kanban columns snapping back to a task when scrolling after an inline edit or modal save. Thanks to @Ender367 for reporting.
- (Discussion #2664) Narrow Agenda cards show the full time range and its badges on a line above attachments and other properties. Thanks to @dh-gh-1 for the suggestion.
