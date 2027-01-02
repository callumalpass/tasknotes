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

- (#2803) Dependencies now block according to their relationship type: finish-to-start and start-to-start hold back a task's start, finish-to-finish and start-to-finish its finish. Cards show **Blocked · start** or **Blocked · finish**, and each status has a **Category** (Not started, Started or Completed) that tells dependencies when a task has started. If you only use the dependencies TaskNotes creates, which are finish-to-start, there is nothing to change: they block and release as before, and only the card wording is new. See [How blocking is evaluated](https://tasknotes.dev/features/task-management/#how-blocking-is-evaluated). Thanks to @renatomen for implementing.
- (#2804) Added an opt-in **Advanced dependency types** setting to choose each dependency's relationship type and lag in the task dialog and from the task menu. It is off by default; if you leave it off, nothing changes and there is nothing to set up. See [Choosing a relationship type and lag](https://tasknotes.dev/features/task-management/#choosing-a-relationship-type-and-lag). Thanks to @renatomen for implementing.

## Changed

- Added pre-release checks for CSS compatibility and plugin capabilities reported by the Obsidian community directory.

## Fixed

- Release notes keep the same dates and order when TaskNotes is built without Git history, so the community directory can reproduce the published bundle.

- (#2895) Fixed an empty suggestion popup covering fields when there are no matching contexts or tags in the task form. Thanks to @PetiteAnse for reporting.

- (#2897) Restored the accent on Create and Save in task dialogs with Catppuccin, and fixed scrolling property pills showing beside More fields on mobile. Thanks to @rierek for reporting.
