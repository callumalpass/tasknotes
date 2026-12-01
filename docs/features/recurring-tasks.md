# Recurring Tasks


TaskNotes recurring tasks use RFC 5545 RRule strings with `DTSTART` support and dynamic next-occurrence scheduling. The model separates recurrence patterns from the next planned instance, and can also create normal task notes for individual occurrences when an instance needs its own content.

If you are new to recurring tasks in TaskNotes, think of the recurrence rule as the long-term plan and the `scheduled` field as the next concrete commitment. Most day-to-day editing affects `scheduled`, while recurrence editing changes the plan itself.

## Core Concepts

Recurring tasks operate on two independent levels:

1. **Recurring Pattern**: Defines when pattern instances appear (controlled by `DTSTART` in the recurrence rule)
2. **Next Occurrence**: The specific date/time when you plan to work on the next instance (controlled by the `scheduled` field)
3. **Materialized Occurrence Notes**: Optional child task notes for specific occurrence dates, used when an occurrence needs its own checklist, status, time tracking, or body content

This separation lets you reschedule the next occurrence without changing the pattern.

## Setting Up Recurring Tasks

In practice, setup is usually a two-step flow: choose a pattern, then check whether the next scheduled occurrence matches how you actually want to execute the next instance.

### Creating Recurrence Patterns

You can create recurring tasks through:

1. **Recurrence Context Menu** in task modals for presets or custom options
2. **Preset Options** such as daily, weekly, or monthly
3. **Custom Recurrence Modal** with date/time pickers and RRule configuration

### Required Components

Recurring tasks require:

- **Recurrence Rule**: RRule string with `DTSTART`
- **Scheduled Date**: Next occurrence date (independent from the pattern)

Materialized occurrence notes add two system fields to the occurrence note:

- `recurrence_parent`: link/path back to the recurring parent task
- `occurrence_date`: the occurrence date represented by the note

### DTSTART Integration

`DTSTART` is the anchor for pattern generation. It controls where the rule begins and, when time is included, the default time for future pattern instances.

- **Date-only**: `DTSTART:20250804;FREQ=DAILY`
- **Date and time**: `DTSTART:20250804T090000Z;FREQ=DAILY`

Standard multiline rules are also supported, with `DTSTART` and `RRULE` on separate lines. Updating a completion anchor changes the date without discarding the existing clock, timezone parameters, or `RRULE`, `RDATE` and `EXDATE` lines. Date-only anchors remain date-only.

## Recurring Task Due Date

When a recurring task is completed, `scheduled` advances to the next occurrence. By default, `due` does not change.

Enable `Maintain due date offset in recurring tasks` in **Settings → TaskNotes → Time & reminders → Recurring tasks** to preserve due/scheduled spacing.

Example:

- Scheduled: `2025-01-01`
- Due: `2025-01-03`
- Recurrence: weekly

If the task advances to `scheduled: 2025-01-08`, the due date becomes `2025-01-10` when this setting is enabled.

This setting is most useful when due dates represent a fixed lead/lag relative to scheduled work (for example, "due two days after execution"). If due dates are independent deadlines, leaving the setting off is usually clearer.

## Recurrence Pattern Examples

```text
DTSTART:20250804T090000Z;FREQ=DAILY
→ Daily at 9:00 AM, starting August 4, 2025

DTSTART:20250804T140000Z;FREQ=WEEKLY;BYDAY=MO,WE,FR
→ Monday, Wednesday, Friday at 2:00 PM, starting August 4, 2025

DTSTART:20250815;FREQ=MONTHLY;BYMONTHDAY=15
→ 15th of each month (all-day), starting August 15, 2025

DTSTART:20250831;FREQ=MONTHLY;BYMONTHDAY=-1
→ Last day of each month (all-day), starting August 31, 2025

DTSTART:20250801T100000Z;FREQ=MONTHLY;BYDAY=-1FR
→ Last Friday of each month at 10:00 AM, starting August 1, 2025
```

## Dynamic Scheduled Dates

The `scheduled` field automatically tracks the next uncompleted occurrence:

1. Initially set to the `DTSTART` date
2. Advances when occurrences are completed
3. Recalculates when the rule changes
4. Can be manually rescheduled independently

This behavior keeps recurring tasks practical in real planning: you can preserve a stable weekly/monthly pattern while still adapting the immediate next occurrence to calendar realities.

## Materialized Occurrence Notes

Most recurring tasks can remain virtual: the parent task stores `complete_instances` and `skipped_instances`, and TaskNotes renders each calendar/list instance from that parent. Materialized occurrence notes are for heavier instances where the date-specific work needs its own note.

Good uses include:

- A weekly review where each week needs a separate agenda and notes
- A maintenance task where each visit needs photos, links, or a checklist
- A recurring meeting where every occurrence should have its own time entries and completion state

To create one manually, right-click a recurring task card or calendar occurrence and choose **Open or create occurrence note**. Dragging a pattern instance to another day in the calendar also creates its occurrence note. The Task Action Palette also exposes **Open or create occurrence note** for recurring tasks. If a matching note already exists for the same parent and date, TaskNotes opens it instead of creating a duplicate.

An occurrence note is an ordinary TaskNotes task. It appears in views, can be edited like any other task, and shows an occurrence pill that links back to the recurring parent. On the calendar, a materialized occurrence replaces the matching virtual parent occurrence for the same parent/date pair, so you do not see both the generated instance and the note-backed instance at the same time.

Its frontmatter includes:

```yaml
recurrence_parent: "[[Tasks/Weekly review]]"
occurrence_date: "2026-06-01"
scheduled: "2026-06-01T09:30"
timeEstimate: 45
```

When TaskNotes creates an occurrence note, it copies the parent fields that describe how that instance should be planned: title, priority, scheduled time, due offset, contexts, projects, tags, reminders, dependencies, details, custom properties, and time estimate. Date-like fields are rebased onto the occurrence date, so a parent scheduled at `09:30` creates an occurrence scheduled at `09:30` on the selected date, and a due date one day after the parent scheduled date stays one day after the occurrence scheduled date.

Occurrence notes can use a separate template from regular new tasks. Set `occurrence_template` on the recurring parent to point at a template note, or configure **Settings → TaskNotes → Task creation → Templates → Occurrence note template file** as a global fallback. Parent-level `occurrence_template` wins over the global fallback. If neither occurrence-specific template is configured, occurrence note creation keeps the normal body template behavior.

The parent task remains the source of the recurrence rule and series history. Occurrence notes do not copy the parent's `recurrence`, `complete_instances`, `skipped_instances`, `completedDate`, calendar provider IDs, or `timeEntries`. New time entries belong to the occurrence note once you track time there.

### Occurrence Filenames

By default, materialized occurrence notes use the existing filename behavior: the parent title followed by a numeric suffix. To opt in to custom filenames, set **Occurrence filename template** under **Settings → TaskNotes → Task files → Filenames**. For example, `{{title}} — {{occurrenceDate}}` produces `Weekly review — 2026-08-01.md`.

Occurrence filename templates support all regular filename variables plus these occurrence-specific variables:

- `{{occurrenceDate}}` - occurrence date, such as `2026-08-01`
- `{{occurrenceWeek}}` - ISO week, such as `2026-W31`
- `{{occurrenceMonth}}` - month, such as `2026-08`
- `{{occurrenceYear}}` - year, such as `2026`
- `{{occurrenceMonthName}}` - full month name, such as `August`

Choose the date granularity explicitly in the template; TaskNotes does not infer it from the recurrence rule. A recurring parent can override the global template with the frontmatter property configured by **Occurrence template override property** (by default, `occurrenceFilenameTemplate`):

```yaml
occurrenceFilenameTemplate: "{{title}} ({{occurrenceWeek}})"
```

Leaving the global template empty preserves the existing filename behavior. TaskNotes never renames existing occurrence notes, and filename collisions continue to receive a numeric suffix.

### Occurrence Note Policies

Right-click a recurring parent and open **Occurrence notes** to choose its policy:

- **Create manually**: occurrence notes are only created by explicit action, such as the menu command or dragging a pattern instance to another day.
- **Create next after completion**: after you complete a materialized occurrence note, TaskNotes creates the next occurrence note.
- **Rolling window**: defined by the TaskNotes spec, but not automated in the plugin yet.

When **Create next after completion** is enabled, creating the first occurrence is still a deliberate action. After that, completing the occurrence note advances the parent recurrence state and materializes the next scheduled occurrence.

HTTP API and MCP clients can create occurrence notes without using the desktop context menu. Use `POST /api/tasks/:id/materialize-occurrence` or the MCP `tasknotes_materialize_occurrence` tool with a parent task path and occurrence date. Completing a recurring instance through the API or MCP also respects existing occurrence notes and the **Create next after completion** policy.

The same submenu also controls the next-note trigger:

- **Completion only**: create the next occurrence note only when the current occurrence is completed.
- **Completion or skip**: create the next occurrence note when the current occurrence is completed or skipped.

Skip/unskip controls appear on materialized occurrence notes when a skipped status is configured. Skipping an occurrence preserves the note, updates its status, and reconciles the parent `skipped_instances` list.

### Completion Reconciliation

When a materialized occurrence note is completed, TaskNotes updates both sides of the relationship:

- The occurrence note is completed like a normal task.
- The parent adds the occurrence date to `complete_instances`.
- The parent removes that date from `skipped_instances` if needed.
- The parent recalculates `scheduled` to the next uncompleted occurrence.
- If the parent policy is **Create next after completion**, TaskNotes creates the next occurrence note idempotently.

Uncompleting an occurrence note removes the date from the parent's `complete_instances` list, but it does not delete later occurrence notes that were already created.

### Example Behavior

```yaml
# Initial state
recurrence: "DTSTART:20250804T090000Z;FREQ=DAILY"
scheduled: "2025-08-04T09:00"
complete_instances: []

# After completing Aug 4
recurrence: "DTSTART:20250804T090000Z;FREQ=DAILY"
scheduled: "2025-08-05T09:00"
complete_instances: ["2025-08-04"]

# After manually rescheduling next occurrence
recurrence: "DTSTART:20250804T090000Z;FREQ=DAILY"
scheduled: "2025-08-05T14:30"
complete_instances: ["2025-08-04"]
```

### Rescheduling a virtual occurrence

Moving the next occurrence of a **scheduled-anchored** native recurring task replaces its original calendar placement; it does not create an extra occurrence or change the series cadence. TaskNotes retains the original rule date as the occurrence's identity:

```yaml
scheduled: 2026-10-12
recurrence: DTSTART:20261018;FREQ=YEARLY
recurrence_original_date: 2026-10-18
```

This occurrence appears on 12 October, not again on 18 October. Completing or skipping it records **18 October** in `complete_instances` or `skipped_instances`, and advances to the next unprocessed rule occurrence. Completed/skipped history remains keyed to the original rule dates, not to the day the work was performed. The completion notice and **Undo** refer to that same identity; Undo restores the moved schedule and its identity together.

If a move lands on another actual rule date, the two commitments remain distinct even though they share a placement. The ordinary task checkbox acts on the pending moved occurrence; an explicitly selected calendar pattern instance acts on its own rule date. API callers can omit the action date to select the pending occurrence, or pass its original identity. An off-pattern moved execution date also resolves to that known identity; an explicit pattern date is never reassigned to another occurrence.

`recurrence_original_date` is an optional, provider-independent `YYYY-MM-DD` system property. Moving the pending occurrence again retains its first original date. Returning it to its original day removes the property. A time-only edit does not change its day identity. TaskNotes removes the property when a next occurrence is selected (even if it shares the moved placement date) or the recurrence rule/anchor changes; an exhausted series whose schedule cannot advance keeps it so the last occurrence does not reappear as incomplete. Materializing a moved occurrence gives its note the original `occurrence_date` and the moved `scheduled` placement.

TaskNotes captures this identity when rescheduling through its controls or task service/API. Existing off-pattern notes without an original-date marker are not assigned a guessed identity. When editing YAML directly, retain/set `recurrence_original_date` explicitly if you know which original rule occurrence is being moved; remove it when intentionally replacing the series. Existing Google Calendar exception fields retain their legacy behavior and are not rewritten into the new format. Completion-anchored recurrences keep their existing re-anchoring behavior.

## Calendar Drag and Drop

Calendar interactions follow the same model distinction: drag the concrete next item to reschedule execution, or drag a pattern instance to change the series' time or move that one instance.

Recurring tasks can show:

- **Next occurrence** (solid border): dragging updates only `scheduled`
- **Pattern instances** (dashed border): dragging to another time on the same day updates the time in `DTSTART`, which moves every later pattern instance. Dragging to another day, or between the all-day row and a time slot, creates an occurrence note for that instance at the drop position and leaves the rule unchanged. See [Calendar Views](../views/calendar-views.md#drag-and-drop-behavior).
- **Materialized occurrence notes**: dragging updates the occurrence note's own `scheduled` or `due` date like a normal task, without changing the parent's recurrence rule

In list mode and the Agenda, the card for a pattern instance shows that instance's scheduled date as read-only text and leaves out the task's due date. To give one instance its own dates, create an occurrence note for it.

![Recurring tasks in calendar week view](../assets/views-calendar-week.png)

Materialized occurrence notes keep `occurrence_date` as their identity. If you drag the note for the June 1 occurrence to June 2, it is still the June 1 recurrence instance, now scheduled for June 2. TaskNotes suppresses the June 1 virtual parent event and leaves the June 2 virtual occurrence alone unless that date also has its own materialized note.

## Completion Tracking

Each occurrence can be completed or skipped independently (task cards, calendar menus, task edit modal completion calendar).

Checking off a recurring task shows a notification with the occurrence date and the next scheduled date, both including the year. **Undo** remains available for 15 seconds and reverses that specific checkoff, including its scheduling changes and any checklist reset. Undo refuses to overwrite later changes to the occurrence or schedule. Materialized occurrence notes are retained when undoing their completion, as with manually marking them incomplete. Notifications and Undo apply to interactive recurring checkoffs, not API calls.

Dropping a recurring task on a status marked **Completed** in a Kanban or Task List view does the same as checking it off: it completes the occurrence shown on the card instead of setting the task to that status. To change the task's own status, use the context menu or edit modal.

When you complete an occurrence from the context menu, you can choose which date it is recorded against — today, the occurrence's scheduled date, its due date, or a date you pick (see [Completing Tasks](task-management.md#completing-tasks)). Completion-anchored recurrences resolve *on schedule* to the newly scheduled date, an explicit re-anchor.

Completions and skips are recorded against an occurrence of the rule. For a scheduled-anchored series, a date that is not an occurrence is recorded against the series' open occurrence. When the series has none, such as after a `COUNT` or `UNTIL` series has ended, the context menu offers **Completed today** and the other actions disabled, and the edit modal's completion calendar only lets you click the series' own dates. Dates already recorded can still be cleared. Completion-anchored series can record any date.

With **Reset status after each occurrence** turned on under [Settings → Time & reminders → Recurring tasks](../settings/features.md#recurring-tasks), completing or skipping an occurrence moves the series to the **Next status** of the first status marked **Completed** under [Settings → Task Properties](../settings/task-properties.md), so a status reached during one occurrence does not carry into the next. The setting is on in new setups, where TaskNotes' built-in Done status moves on to Open, and off in setups saved before it existed. **Undo** restores the previous status. With the setting off, or without a Next status on that completed status, the series keeps its status, and a task already in a completed status keeps it.

With the reset on and a Next status set, clicking a recurring task's status indicator follows the status cycle, as it does for other tasks: it moves the series to the next status, and when that status is marked **Completed** it completes the occurrence shown on the card instead. Otherwise, the click completes the occurrence directly and keeps the series' status. On a completed occurrence, the click reopens it.

### When a series ends

A series with a `COUNT` or `UNTIL` limit ends once every occurrence its rule generates is completed or skipped. Completing or skipping that last occurrence sets the task to the first status marked **Completed**, so it is treated like any other completed task: it drops out of views that hide completed tasks, and if that status has **Auto-archive** turned on, the task is archived after the status's delay (see [Auto-Archiving](task-management.md#auto-archiving)). Reopening one of its occurrences sets the task back to the **Next status** of that completed status, or the default status. Dates recorded outside the rule do not count towards the end of a series. Series without a limit never end, and are never auto-archived.

Completed instances are stored in:

```yaml
complete_instances: ["2025-08-04", "2025-08-06", "2025-08-08"]
```

Skipped instances are stored in:

```yaml
skipped_instances: ["2025-08-05"]
```

When completion changes, `scheduled` updates to the next uncompleted instance. If a materialized occurrence note exists for a date, that note's own status takes precedence for that occurrence, and TaskNotes reconciles the parent compatibility lists during completion, uncompletion, skip, and unskip actions.

This means completion history and next-action planning stay synchronized automatically, without manually advancing recurring tasks.

### Rescheduling and recorded instances

When you change the scheduled date from the context menu or the scheduled-date field of a **scheduled-anchored** recurring task, moving the next occurrence keeps its original rule date in `recurrence_original_date` and leaves other occurrences' completed and skipped history untouched — even when you move it earlier than a skipped date or onto a previously completed day. When a moved occurrence has no `recurrence_original_date` (such as a Google Calendar-synced task or an older off-pattern note without a marker), moving it onto a day that is already completed or skipped clears only that landing day so the rescheduled occurrence is active there.

For **completion-anchored** recurring tasks, changing the scheduled date re-anchors the timeline and clears every completed and skipped instance dated **on or after** the new date, while keeping older instances as history.

Whenever a reschedule would clear recorded instances from the context menu, the scheduled-date field or the Calendar view (dragging the next occurrence to another day, or dropping the task onto the calendar from a note), TaskNotes asks you to confirm first — listing the dates that will be cleared — and cancelling leaves both the schedule and the recorded instances untouched.

Calendar drag rescheduling uses a separate path and retains its existing recorded-instance clearing behavior.

## Flexible Scheduling

TaskNotes intentionally allows off-pattern scheduling so recurring tasks can absorb real-world disruptions without rewriting the entire recurrence rule.

The next occurrence can be:

- Before `DTSTART`
- Outside the pattern day
- At a different time than pattern instances
- Far ahead while the other pattern occurrences continue unchanged

### Examples

```yaml
# Early start before DTSTART
recurrence: "DTSTART:20250810T090000Z;FREQ=WEEKLY;BYDAY=MO"
scheduled: "2025-08-07T14:00"
```

```yaml
# Off-pattern next occurrence
recurrence: "DTSTART:20250804T090000Z;FREQ=WEEKLY;BYDAY=MO"
scheduled: "2025-08-06T15:30"
```

## Timezone Handling

Recurring task logic uses a UTC anchor approach:

- Pattern generation uses UTC dates
- `DTSTART` dates are interpreted as UTC anchors
- Display adapts to local timezone
- Prevents common off-by-one date issues

The recurrence editor preserves the anchor's calendar date and clock components when opening and saving a rule; it does not reinterpret an existing anchor through the device's timezone. Timed anchors are serialized as `YYYYMMDDTHHMMSSZ`, including seconds. Existing anchors without `Z` are normalized on save using the same clock components, rather than silently shifting their time.

Completing an instance of a **completion-anchored** task moves the anchor to the selected completion day while retaining its existing clock components. Date-only anchors remain date-only. Completing a **scheduled-anchored** task leaves its anchor unchanged. This time-preserving behavior applies to instance completion; explicitly replacing the recurrence rule can still remove or change its time.

## Backward Compatibility

Recurring behavior remains compatible with older task data, so upgrades do not require manual note rewrites.

- Legacy RRule strings without `DTSTART` continue to work using `scheduled` as anchor
- Legacy recurrence objects are converted to RRule format
- Existing tasks continue to function without migration steps
- Mixed formats are handled transparently
