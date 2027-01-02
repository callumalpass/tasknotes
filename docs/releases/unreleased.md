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

- Added pre-release checks for CSS compatibility and plugin capabilities reported by the Obsidian community directory.

## Fixed

- (#2894) Fixed settings changes not reaching the mdbase task type when the vault is on a volume without hard links, such as exFAT or FAT32. Every change showed "could not synchronize the canonical mdbase type" with an `ENOTSUP` error, and a new vault on such a volume never got its `_mdbase` files. On macOS, a v4 collection on such a volume now upgrades too. Thanks to @pastasalad4ever for reporting.

- (#2901) TaskNotes commands such as Create new task now show icons in Obsidian's mobile navigation bar and editor toolbar. Thanks to @rierek for reporting.

- Release notes keep the same dates and order when TaskNotes is built without Git history, so the community directory can reproduce the published bundle.

- (#2895) Fixed an empty suggestion popup covering fields when there are no matching contexts or tags in the task form. Thanks to @PetiteAnse for reporting.

- (#2897) Restored the accent on Create and Save in task dialogs with Catppuccin, and fixed scrolling property pills showing beside More fields on mobile. Thanks to @rierek for reporting.

- (#934) Fixed emoji being cut from tags and contexts when a checkbox line is converted to a task. Converting `- [ ] Pay rent 📅 2026-01-15 #home🏠` now saves the tag `home🏠` and the due date. Before, it saved `home` and left the date and 🏠 in the title. Emoji that mark Tasks fields, such as ✅ and ⏳, still end a tag. A tag with emoji in a custom property on a task card is now one link that opens the full tag. Thanks to @Glint-Eye for reporting and @Oblique82 for confirming this for contexts.
