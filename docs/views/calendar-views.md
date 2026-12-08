# Calendar Views


TaskNotes provides two calendar-based views: the **Mini Calendar** and the **Calendar View**. Both operate as Bases views (`.base` files) and require the Bases core plugin to be enabled in Obsidian.
Mini Calendar is date-density and navigation focused, while Calendar View is scheduling focused.

![Calendar Month View](../assets/views-calendar-month.png)

## Bases View Architecture

Calendar views in TaskNotes v4 are implemented as Bases views, which means:

- Calendar views are created as `.base` files in your vault
- Configuration is controlled through YAML frontmatter in the base file
- The Bases plugin is an official Obsidian core plugin and must be enabled
- Views can be opened in tabs, pinned, and managed like other Obsidian views
This architecture makes calendar behavior auditable. Filters, formulas, and display options are stored with the view file, so they are versionable and easy to share across vault setups.

## Mini Calendar View

The Mini Calendar displays a month-based view that shows which days contain tasks or other dated notes. It provides navigation and an overview of your task distribution across time.

![Mini Calendar View](../assets/views-mini-calendar.png)

### Features

- **Date Navigation**: Click any date to open a fuzzy selector modal showing all notes associated with that date
- **Keyboard Navigation**: Navigate the calendar using arrow keys and select dates with Enter
- **Date Density**: Small marks beneath dates show the density of tasks or notes without filling the cells. Today keeps the strong accent mark independently of the selected date.
- **Configurable Date Property**: Set which date property to track (not limited to tasks - can display any dated notes based on configured property)
- **Month Navigation**: Browse forward and backward through months to view historical and future task distribution
Mini Calendar is commonly used as an entry view: select a date, then open Task List, Agenda, or Calendar for execution.

## Calendar View

The Calendar View provides multiple view modes (month, week, day, year, list, and custom days) with drag-and-drop scheduling and time-blocking capabilities. Tasks can be created by clicking on dates or time slots, and rescheduled by dragging them to new dates or times. To schedule a task from elsewhere, drag its inline task widget, or its card in a Task List or Kanban view, onto a date or time slot: TaskNotes sets the task's scheduled date, with a time when it is dropped on a time slot.

### Selecting and Rescheduling Multiple Tasks

Use **Shift-click** to start a selection or select a range, then click or **Ctrl/Cmd-click** markers to add or remove them. You can also turn on **Select tasks** in the calendar toolbar, then click or tap tasks. While no selection is active, Ctrl/Cmd-click or middle-click opens a task's note in a new tab. Selected tasks have an outline, and the selection badge shows the number of distinct tasks. Escape or the badge clears the selection. Navigating to another date range clears it too. Selection is shared across Task List, Kanban, and Calendar panes, so clearing it in one clears it in all of them.

Open **Task options** in the toolbar, or right-click a selected marker, to change the selected tasks together. **Scheduled date** and **Due date** open the date picker, with quick dates, +/- day and week options and **Pick date & time…** for any date with an optional time. A date assigns the same value to every selected task, and the +/- options move each task's own date; choosing a date without a time makes that property date-only. Dismissing the picker leaves the tasks unchanged.

Drag a selected marker to move the group while keeping relative dates and local times:

- Dragging a scheduled marker changes scheduled dates only. Dragging a due marker changes deadlines only.
- Each selected task must have a visible, editable marker of the same type. Incompatible or hidden selections are rejected before writing.
- Date-only tasks stay date-only. Timed tasks retain their relative times, including across daylight-saving changes. A group drag cannot convert the dragged marker between all-day and timed areas.
- Recurring templates/previews, scheduled-to-due span bars, tracked time, external events, and property-based events are not included in task selection. Materialized occurrence notes with ordinary scheduled/due markers can be selected.
- **Undo** is available briefly after a group move. It refuses to overwrite a task whose dates have since changed. If a write fails partway through, the result reports the number moved and Undo covers those successful moves.

The focused marker's Alt+arrow keyboard move also moves the selected group. Resizing remains a single-task action. While dragging, the other selected markers preview their proposed dates with dashed outlines, including in crowded cells with a "+ more" limit. Preview markers are non-interactive, and no task files change until you drop. Escape, a cancelled pointer gesture, or the window losing focus removes the previews.

### View Modes

The Calendar View supports the following view modes:

- **Month**: Month grid showing all-day and timed events. By default, clicking a day opens the creation menu and clicking a date number opens the daily note. Turn on **Show selected day panel** in the view options to select a day and list its tasks, with **Add task** for that date.

Busy timed columns collapse overlapping appointments into a labelled stack when there is not enough room to read them side by side. Open the stack to access its appointments without widening the whole week. At narrow widths, day buttons above the grid reveal offscreen dates; **Today** also brings the current day into view. Overflow lists stay within the visible calendar pane and scroll vertically. All-day bars use single-line ellipsis in the grid, while overflow rows wrap their titles.
- **Week**: Week view with hourly time slots for detailed scheduling
- **Day**: Single day view with hourly breakdown
- **Year**: Annual overview showing event distribution across months
- **List**: Chronological list of events. TaskNotes also includes a dedicated Agenda command that opens this mode via its own `.base` file for quick reviews.
  Task cards in the list leave out the scheduled or due date their row already sits under. Click the calendar or flag icon before a task (which also shows the time of timed tasks) to change that date. Recurring tasks show their occurrence date on the card instead.
- **Custom Days**: Configurable multi-day view (2-10 days)
View modes can be switched within a single `.base` file based on planning horizon (day, week, month, year, or custom range).

The view switch shows full names when there is room and short labels in narrow panes. A week view temporarily opens as a list below 640px unless you explicitly choose a view in that pane. This automatic adjustment does not change the `.base` file, and widening the pane restores the week view.

Constrained calendar blocks prioritize the task title over glyphs and time labels; hover for the full details. Due markers use a flag and dotted edge to distinguish a deadline from the same task's scheduled placement. List entries retain their event times and label deadlines separately. Recurring projections remain available through the date's **+ more** chooser on crowded days.

| Week View | Day View | Year View |
|-----------|----------|-----------|
| ![Week View](../assets/views-calendar-week.png) | ![Day View](../assets/views-calendar-day.png) | ![Year View](../assets/views-calendar-year.png) |

### Performance Improvements

The Calendar View uses virtual scrolling to maintain performance when displaying large numbers of events. This allows the calendar to handle extensive task lists and long time ranges without degradation in responsiveness.

### Custom Days View

The Custom Days view provides a configurable multi-day calendar that displays between 2-10 days at once. This view addresses screen space utilization by offering a middle ground between the single-day view and the full week view.

#### Key Features

- **Configurable Duration**: Set the number of days to display (2-10 days) via Settings > Calendar > Custom view day count
- **TimeGrid Format**: Uses the same hourly time slots and time-based event layout as Week and Day views
- **Real-time Updates**: The view updates immediately when the day count setting is changed
- **Default Configuration**: Ships with 3 days displayed by default for optimal space utilization

#### Use Cases

The Custom Days view is particularly useful for:
- Users who find the single-day view too wide and wasteful of screen space
- Planning workflows that require seeing a few days at a glance without the full week
- Detailed scheduling tasks that benefit from the time-grid format
- Customizing the viewing window to match personal preference and screen size

#### Configuration

1. **Select the View**: Choose "Custom Days" from the calendar toolbar alongside Month, Week, Day, and Year views
2. **Adjust Day Count**: Navigate to Settings > Calendar > Custom view day count and use the slider to select 2-10 days
3. **Set as Default**: Optionally set "Custom Days" as your default view in Settings > Calendar > Default view

### Recurring Task Support

The Calendar View provides recurring task management with visual hierarchy and drag-and-drop behavior.

#### Visual Hierarchy

Recurring tasks are displayed with distinct visual styling:

- **Next Scheduled Occurrence**: Solid border with full opacity, representing the specific date/time when you plan to work on the next instance
- **Pattern Instances**: Dashed border with reduced opacity (70%), showing preview of when future recurring instances will appear based on the DTSTART and recurrence rule

#### Drag and Drop Behavior

The calendar provides different behaviors depending on which type of recurring event you drag:

**Dragging Next Scheduled Occurrence (Solid Border)**:

- Updates only the `scheduled` field in the task
- Reschedules just that specific occurrence to the new date/time
- Leaves the recurrence pattern unchanged
- Notice: "Rescheduled next occurrence. This does not change the recurrence pattern."

**Dragging Pattern Instances (Dashed Border)**:

What a drop changes depends on where the instance lands:

- **Same day, another time**: updates the time in the recurrence rule's `DTSTART`, so every later pattern instance appears at the new time. The independently scheduled next occurrence keeps its own time. Notice: "Series time changed to 14:00. Later occurrences now appear at this time; the next occurrence keeps its own time."
- **Another day, or between the all-day row and a time slot**: moves only that instance. TaskNotes creates an [occurrence note](../features/recurring-tasks.md#materialized-occurrence-notes) for the instance's date, scheduled where you dropped it, and leaves the recurrence rule unchanged. Notice: "Moved the Nov 29, 2026 occurrence to Nov 30, 2026 09:00. Other occurrences are unchanged." Undo deletes the new occurrence note.
- **Same day and time**: nothing changes.

Resizing a pattern instance changes the task's time estimate, which every instance uses.

#### Flexible Scheduling

The next scheduled occurrence can appear on any date, even:

- Before the DTSTART date
- On days that don't match the recurring pattern (e.g., Tuesday for a weekly Monday pattern)
- At different times than the pattern instances

This flexibility allows for complete control over both the recurring pattern and individual occurrence scheduling.

### View Options

Open a Calendar Base, then open its view settings from the Bases toolbar. These collapsible sections change only that saved view:

- **What to show**: scheduled and due tasks, recurring tasks, time entries, timeblocks, and events from note properties. Scheduled-to-due spans appear when both scheduled and due tasks are enabled.
- **Layout**: calendar mode, custom/list day count, height, week start, clock format, week numbers, weekends, today's highlight, and search.
- **Time grid**: all-day area, day start/end, time between grid lines, time slot height, pinch to resize, initial scroll time, current-time marker, and hourly breakdown. Available for Week, Day, and Custom days.
- **Day cells**: events shown before a “+ more” link, for Month, Year, and the all-day area of time-grid views. `0` chooses the automatic limit.
- **Property-based events**: start, end, and title properties. Hidden when property-based events are off.
- **Advanced**: opening date (fixed or taken from a property), daily-note creation, completed/skipped recurring instances, today column width, drag/resize step, selection preview, overlapping events, minimum event height, simultaneous-event limit, and the row-limit override.
- Connected calendars have their own visibility sections.

The **row limit override** in Advanced takes priority over the Day cells limit when positive. It counts rows including the “+ more” link; `0` turns off the override, not the ordinary event limit. The simultaneous-event limit applies to timed events; `0` means no limit.

Existing `.base` keys and their values have not changed. Moving a control to Advanced does not reset it. Older files with settings nested under `config:` or `options:` are still read; direct view keys take precedence. Remove a per-view key to return to the plugin default on the next opening.

For reusable setups, save separate Bases (for example a Day planner, Month overview, or List/Agenda) with different settings; there is no preset selector that overwrites several settings at once.

The Calendar View provides several display options that control what types of events appear on the calendar:

- **Show scheduled**: Display tasks with scheduled dates
- **Show due**: Display tasks with due dates
- **Show timeblocks**: Display time-blocking entries
- **Show recurring**: Display recurring task events
- **Calendar subscriptions**: Show or hide each ICS calendar subscription
- **Show time entries**: Display time tracking entries
- **All-day slot**: Show or hide the all-day event area at the top of time grid views (Week, Day, and Custom views)
- **Show hourly breakdown**: Turn this off to show only the all-day area in Week, Day, and Custom views. The all-day area then fills the calendar height (unless the height is set to auto) and shows every event by default. Timed events are not shown while the hourly breakdown is hidden.
- **Events before “+ more”** (Day cells): Limit events in Month and Year day cells and the all-day area of Week, Day, and Custom views. `0` uses the automatic limit. **Row limit override** (Advanced) takes precedence when positive, counts the “+ more” row, and is disabled at `0`.
- **Create daily notes from date links**: Let date header links create a missing daily note before opening it. Turn this off if date links should only open existing daily notes.
- **Pinch to resize** (touch): Spread or pinch two fingers on the time grid to change the slot height, between 16 and 96 pixels. The time under your fingers stays in place. The new height is kept on that device only, and applies until the configured **Time slot height** changes. Turn the option off to let the pinch reach the page instead.
- **Drag and resize step** (Advanced): Set `snapDuration` when you want events to drag or resize in smaller increments than the visible `slotDuration`, such as 5-minute dragging on a 30-minute grid.
- **Span tasks between scheduled and due dates**: Display tasks as multi-day bars spanning from their scheduled date to their due date (see below)
Multiple saved calendar views can store different option sets (for example planning vs focus), avoiding repeated manual toggles.

The **All-day slot** option is particularly useful when you have many all-day tasks on a single date, as hiding it can resolve scrolling issues and make the hourly time slots more accessible. When disabled, all-day events will not be displayed in time grid views, but they will still appear in month view.

#### Property-based event colours

Property-based events use the theme accent colour. To colour them differently, use a [CSS snippet](https://help.obsidian.md/snippets). Each property-based event has a `data-file-path` attribute with its note's vault-relative path, so a snippet can match notes by folder or name. This snippet colours events from notes in the `Meetings` folder blue:

```css
.tnc-item[data-event-type="property-based"][data-file-path^="Meetings/"] {
	--tnc-c: var(--color-blue) !important;
}
```

`--tnc-c` sets the event's colour; the calendar uses it for the left border and a lighter tint of it for the fill, as it does for task events. `!important` is needed because the calendar sets the accent colour on each event directly. Theme colours such as `var(--color-blue)` follow light and dark mode.

#### Multi-Day Task Spans

The **Span tasks between scheduled and due dates** option provides a visual representation of task duration on the calendar. When enabled:

- Tasks with both a scheduled date and a due date display as a single bar spanning across all days from the scheduled date to the due date
- This replaces the separate scheduled and due markers for qualifying tasks
- Tasks with only a scheduled date or only a due date continue to display as single-day events
- Span events are shown as all-day bars with the task's priority color
- Span events are read-only on the calendar (edit the underlying scheduled/due dates to modify)

This option is useful for project planning and visualizing how long tasks are expected to take, similar to Gantt chart-style views.

These display options are preserved when you save a view, allowing you to create specialized calendar views that show only specific types of events and maintain those preferences across sessions.

### OAuth Calendar Integration

The Calendar View supports bidirectional synchronization with external calendar services through OAuth authentication:

- **Google Calendar**: Connect to Google Calendar accounts to display and sync events
- **Microsoft Outlook**: Connect to Microsoft Outlook accounts for calendar integration

#### Synchronization Behavior

- External calendar events appear alongside TaskNotes tasks in all calendar views
- Drag and drop events to reschedule them - changes sync back to the external calendar service
- Events from external calendars respect the same view options and display settings as native TaskNotes tasks

#### Configuration

OAuth calendar connections are configured through the TaskNotes settings panel. Authentication uses standard OAuth flows to securely connect to external services.

### Time Entry Editor Modal

The Calendar View includes a Time Entry Editor Modal for creating time tracking entries directly from the calendar interface.

#### Creating Time Entries

- Drag on the calendar to select a time range
- When the selection menu appears, choose **Create time entry**
- The modal opens with the start and end times pre-populated based on the selection, and the entry can be linked to a task or left standalone

#### Editing Time Entries

Time entries displayed on the calendar can be selected to open the Time Entry Editor Modal for modification. The modal opens scrolled to the entry you clicked, with that entry highlighted; this also applies to **Edit time entries** in the entry's right-click menu. The modal provides fields for adjusting start time, end time, associated task, and other time entry metadata.

### Filtering and View Configuration

Calendar filtering is configured through the Bases YAML frontmatter in the `.base` file. This allows you to define which tasks and events appear in each calendar view. Filtering options include task properties, date ranges, tags, and other criteria supported by the Bases plugin.

Saved calendar views retain their filter configuration, display options, and view mode, allowing you to create specialized calendar views for different purposes.
