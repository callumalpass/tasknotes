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

- (#2742) Aligned the Start and End time inputs to the same right-aligned width and tightened vertical spacing in the Time Entries dialog so more entries fit on screen. Thanks to @Oneiran for suggesting this.

## Fixed

- (#2633) Fixed the Calendar view clearing a recurring task's completed and skipped occurrences without asking. Dragging the next occurrence to another day, or dropping the task onto the calendar from elsewhere, such as a task link in a note, now asks first and lists the dates it would clear, as the date picker does; **Cancel** leaves the task where it was, with its history. See [Recurring Tasks](https://tasknotes.dev/features/recurring-tasks/#rescheduling-and-recorded-instances).
  - Thanks to @martin-forge for contributing
- (#2751) Fixed subtask (and dependency) task cards inside the Task Edit modal failing to open property pickers from the right-click context menu or by clicking the priority dot or date buttons, and ensured linked task rows update immediately after quick edits. Thanks to @Glint-Eye for reporting.
- (#2739) Keyboard shortcuts shown in task context menus now open the corresponding action. Thanks to @Oneiran for reporting.
- (#2734) You can now edit the start and end times of an existing timeblock in its calendar dialog. Thanks to @Oneiran for reporting.
- (#2735) You can now resize timed tasks and timeblocks from the top edge in the Day and Week calendar grids. Thanks to @Oneiran for reporting.
- (#2736) Fixed the `Blocked (x)` count and blocked dependency badge on task cards counting completed blockers; task cards now count and expand only incomplete blockers and hide the indicator once no open blockers remain (thanks to @Oneiran)
- (#2740) Made time entry date headers in the Time Entries dialog follow the configured Calendar locale (falling back to the browser/system locale) and the Date format preference instead of the interface language, so they match the Start and End inputs. Thanks to @Oneiran for reporting.
- (#2754) Fixed the Kanban view Column Width slider not changing rendered column widths in flat or swimlane layouts. Thanks to @monsieurcharriere for reporting.
- (#2756) In a wide Task List, each date now keeps its own column. A task with only a scheduled date no longer shows it where other rows show the due date, and the other properties line up from row to row. Thanks to @kazerniel for reporting.
