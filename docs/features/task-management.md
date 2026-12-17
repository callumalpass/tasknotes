# Task Management


This page covers task creation, properties, projects, dependencies, recurring tasks, and reminders. For the underlying architecture, see [Core Concepts](../core-concepts.md).

Use this page as the operational overview: how tasks are captured, how they are structured, and how relationships/automation behave. Detailed reference content for recurrence and reminders is split into dedicated pages linked near the end.

## Creating and Editing Tasks

You can create and edit tasks in a variety of ways. The primary method is through the **Task Creation Modal**, which can be accessed via the "Create new task" command or by clicking on dates or time slots in the calendar views. This modal provides an interface for setting all available task properties, including title, status, priority, and due dates.

![Task creation modal](../assets/feature-task-modal-filled.png)

TaskNotes keeps a storage title and a filename-safe title separate. When **Store title in filename** is enabled, forbidden filename characters are removed from the filename while the task title is preserved whenever it cannot be represented exactly by that filename. With another filename format, such as timestamp or UUID, the full title is stored in frontmatter.

For existing tasks, the **Quick actions for current task** command opens a keyboard-searchable action palette. It includes status, priority, time-tracking, archive, edit, and date actions, including built-in due and scheduled date presets such as today, tomorrow, this weekend, next week, and next month.

TaskNotes also supports **Natural Language Creation**, which allows you to create tasks by typing descriptions in plain English. The built-in parser can extract structured data from phrases like "Buy groceries tomorrow at 3pm @home #errands high priority." The form updates as you type: removing text undoes what it set, and a field you change by hand keeps your value.

In most workflows, users combine both approaches: fast capture with natural language, then occasional structured edits in the modal when more precision is needed.

### Natural Language Selector Rules

Tag, context, project and custom-field selectors must start at the beginning of input or after whitespace (including tabs). `Task @work` extracts a context; `task@work` and `Task (@work)` remain literal. Boundaries use the original input: `Task @work+project` extracts `work` but keeps `+project` in the title. These selector rules preserve email addresses such as `jane+work@example.com`, URL fragments, and `C++programming`. Status/priority phrase matching and date parsing are separate; this is not a general URL or code shield.

Only the first line is parsed; the remaining lines become details. Wikilinks, quoted spans (double quotes, single quotes or backticks), and backslash-escaped words are protected. For example, `[[Meeting @ Work]]`, `"[[Email@domain.com]]"`, and `\\oggi` are literal text. Quoting removes the surrounding quote delimiters; escaping removes the leading backslash.

Repeated project prefixes remove only the first configured prefix: `++personal` selects project `+personal`. With a custom prefix `::`, `::::personal` selects `::personal`. Linked projects are returned before simple projects, preserving order within each group.

Italian relative days `oggi`, `domani`, and `dopodomani` use the local calendar date. Bare words follow the default date setting; `entro oggi` and `per domani` set Due, while `programmato per oggi` sets Scheduled. This is partial Italian date support, not a complete Italian date grammar. Links, metadata, escaped words, and details containing these words are not converted to dates.

### Highlighting in Natural Language Input

As you type, the parts of the input that set a value are highlighted in the natural language field: dates (blue), recurrence (purple), time estimates (orange), priority (red), status (green), and tags, contexts, projects and custom fields (accent color). Text that is not highlighted becomes the title. A highlighted phrase can still stay in the title, as in "weekly review" or "Monday's meeting", where the phrase both names the task and sets the value.

To keep any highlighted word or phrase as title text, place the cursor immediately after it and press **Backspace**. The highlight disappears, and TaskNotes keeps the text in the title as you type. Press **Backspace** again to delete a character as usual. Editing the released text lets TaskNotes recognize it again. For example, release `May 1` in `Plan the May 1 launch` to keep the date in the title.

To change the colors, target the `tn-nlp-highlight` class, or one kind such as `tn-nlp-highlight--due`, in a CSS snippet.

### Auto-Suggestions in Natural Language Input

The natural language input field includes auto-suggestion functionality that activates when typing specific trigger characters:

- **@** - Shows available contexts from existing tasks
- **#** - Shows available tags from existing tasks
- **+** - Shows files from your vault as project suggestions
- **\*** - Shows available status options (configurable trigger in Settings → TaskNotes → Properties → Status)

In task creation and edit fields, focusing the tags or contexts input also opens the available suggestions immediately, so you can pick from the current vocabulary without typing a first character.

#### Project Suggestions

When typing `+` in the natural language input, you'll see up to 20 suggestions from your vault's markdown files. The suggestions display additional information to help identify files:

```
project-alpha [title: Alpha Project Development | aliases: alpha, proj-alpha]
meeting-notes [title: Weekly Team Meeting Notes]
simple-project
work-file [aliases: work, office-tasks]
```

Project suggestions search across:
- File names (basename without extension)
- Frontmatter titles (using your configured field mapping)
- Frontmatter aliases
- Optional filtering by required tags, folders, and a specific frontmatter property/value defined in Settings → TaskNotes → Properties → Projects → Autosuggestion filters (advanced)

Selecting a project suggestion inserts it as `+[[filename]]`, creating a wikilink to the file while maintaining the `+` project marker that the natural language parser recognizes.


#### Enhanced Project Auto‑suggester (configurable cards)

Project suggestions can display configurable multi‑row cards and support smarter search. Configure up to 3 rows using a simple token syntax in Settings → TaskNotes → Properties → Projects.

- Properties: file.basename, file.name, file.path, file.parent, title, aliases, and any frontmatter key
- Flags:
  - n or n(Label) → show the field name/label before the value
  - s → include this field in + search (in addition to defaults)
- Literals: you can mix in fixed text or emojis between tokens

Examples

- "{title|n(Title)}" → Title: Alpha Project
- "🔖 {aliases|n(Aliases)}" → 🔖 Aliases: alpha, proj-alpha
- "{file.path|n(Path)|s}" → include path in + search as well as display it

Search behavior

- Defaults: + search always includes file basename, title (via your field mapping), and aliases
- |s flag: add more searchable fields on top of the defaults (e.g., file.path or a custom frontmatter key like customer)
- Fuzzy: the project picker always matches fuzzily, so partial and multi‑word queries find projects

Performance tips

- Keep rows to three or fewer for clarity and performance (the UI supports up to 3)
- Prefer specific searchable fields with |s on large vaults

Demo

![Autosuggest projects with spaces](../assets/autosuggest_project_names_with_space.gif)

![Enhanced project autosuggester](../assets/enhanced-project-auto-suggester.gif)


#### Status Suggestions

When typing the status trigger character (default `*`) in the natural language input, you'll see suggestions for all configured status options:

![Status Auto-Suggestion](../assets/auto-suggest-status.gif)

Status suggestions allow quick selection of statuses when creating tasks. For example, typing `*in` shows "In Progress" as a suggestion if that's one of your configured statuses.

Clicking a task card's status indicator cycles through statuses in the order configured under **Settings → TaskNotes → Properties → Status**. A status can optionally define a specific **Next status** for forward cycling; otherwise TaskNotes uses the configured order. Statuses marked **Skip when cycling** are left out of the ordered click cycle, but remain available through menus, suggestions, direct edits, and explicit next-status jumps. When **Reset status after each occurrence** is on and the first status marked **Completed** has a **Next status**, recurring tasks follow the same cycle and complete the occurrence when it reaches a completed status. Otherwise, a click completes the occurrence directly. See [Recurring Tasks](recurring-tasks.md#completion-tracking).

Additionally, you can convert any line type in your notes to TaskNotes using the **Instant Conversion** feature. This works with checkboxes, bullet points, numbered lists, blockquotes, headers, and plain text lines.

## Task Properties

Tasks store their data in YAML frontmatter with properties for status, priority, dates, contexts, projects, tags, time estimates, recurrence, and reminders. Custom fields can extend this structure.

This frontmatter-first design keeps task data editable and portable while supporting consistent behavior across views and widgets.

For property types and examples, see [Core Concepts](../core-concepts.md#yaml-frontmatter). For configuration options, see [Task Properties Settings](../settings/task-properties.md).

### Task Dates

Scheduled and due dates can be date-only or include a time. The **+1 day**, **-1 day**, **+1 week**, and **-1 week** actions in card date menus and task context menus shift the existing date while keeping its local time, including across daylight-saving changes. Date-only values stay date-only; for example, `2026-05-16T21:37` becomes `2026-05-17T21:37` with **+1 day**.

Absolute presets such as **Today** and **Tomorrow** set a date without a time. Use **Pick date & time…** to choose a specific date and time.

## Projects

TaskNotes supports organizing tasks into projects using note-based linking. Projects are represented as links to actual notes in your vault, allowing you to leverage Obsidian's linking and backlinking features for project management.

This model avoids creating a separate project database. Any note can become a project anchor, and task/project relationships remain visible through normal Obsidian link tooling.

### Project Assignment

Tasks can be assigned to one or more projects through the task creation or editing interface. When creating or editing a task, click the "Add Project" button to open the project selection modal. This modal provides fuzzy search functionality to quickly find and select project notes from your vault.

### Project Links

Projects are stored as wikilinks in the task's frontmatter (e.g., `projects: ["[[Project A]]", "[[Project B]]"]`). These links are clickable in the task interface and will navigate directly to the project notes when clicked. Any note in your vault can serve as a project note simply by being linked from a task's projects field.

### Organization and Filtering

Tasks can be filtered and grouped by their associated projects in all Bases-driven task views. Use the Bases filter editor to add `note.projects` conditions, and configure the grouping menu to organize Task List or Kanban boards by project. Tasks assigned to multiple projects will appear in each relevant project group, providing flexibility in project-based organization.

### Project Indicators

TaskCards display visual indicators when tasks are used as projects. These indicators help identify which tasks have other tasks linked to them as subtasks, making project hierarchy visible at a glance.

### Subtask Creation

Tasks can have subtasks created directly from their context menu. When viewing a task that serves as a project, you can select "Create subtask" to create a new task automatically linked to the current project.

## Dependencies

Task dependencies capture prerequisite work using RFC&nbsp;9253 terminology. Dependencies are stored in frontmatter as structured objects:

```yaml
blockedBy:
  - uid: "[[Operations/Order hardware]]"
    reltype: FINISHTOSTART
    gap: P1D
```

- `uid` references the blocking task, typically through an Obsidian wikilink.
- `reltype` is stored with each dependency and defaults to `FINISHTOSTART` for dependencies created in the UI.
- `gap` is optional and uses ISO&nbsp;8601 duration syntax (for example `PT4H` or `P2D`).

TaskNotes stores each dependency in the dependent task’s `blockedBy` field and derives the reverse “Blocking” relationship from it. For example, if Task B is blocked by Task A, B stores a reference to A; A does not need a separate `blocking` frontmatter property. Editing “Blocking” updates the selected dependent tasks’ `blockedBy` fields. Removing a dependency also removes the derived reverse relationship.

Dependencies are separate from project/subtask membership: adding a blocker does not require adding either task to the other’s `projects` field. To view tasks blocked by the current note, use the Relationships widget’s **Blocking** view, which finds them through Bases without a stored `blocking` property.

### Selecting dependencies in the UI

- The task creation and edit modals expose “Blocked by” and “Blocking” buttons that launch a fuzzy task selector. The picker only offers valid tasks, excludes the current note, and prevents duplicate entries.
- The task context menu provides the same selector, enabling dependency management directly from the Task List, Kanban, and calendar views.
- Task cards show a fork icon whenever a task blocks other work. Clicking it expands an inline list of downstream tasks without triggering the parent card’s modal, so you can inspect dependents in place.

These controls create finish-to-start dependencies unless **Advanced dependency types** is on (see below). Other `reltype` values written in frontmatter are preserved and evaluated.

![Task context menu](../assets/feature-task-context-menu.png)

### Choosing a relationship type and lag

Turn on **Advanced dependency types** in [Task Properties settings](../settings/task-properties.md) to set a relationship type and a lag for each dependency. Each row under “Blocked by” and “Blocking” in the task creation and edit modals then shows a button with the dependency’s relationship type and any lag. Hovering it spells out the choice from this task’s side, for example “This can't start until that finishes” on a “Blocked by” row. Clicking it opens a menu with:

- **Relationship**: finish-to-start, start-to-start, finish-to-finish or start-to-finish.
- **Set lag…**: a whole number of days, weeks or hours, stored as the dependency’s `gap` for scheduling. Blocking does not wait for it. Leave the value empty or enter 0 to remove the lag.

![Relationship type menu on a “Blocked by” row](../assets/feature-dependency-type-menu.png)

![Lag dialog](../assets/feature-dependency-lag.png)

In the task context menu, **Add “blocked by”…** and **Add “blocking”…** under Organization → Dependencies then list the four relationship types, and the task selector opens once you pick one. Picking a task that is already linked changes the relationship type of that dependency; it does not add a second one. The menu does not set a lag.

![Relationship types in the task context menu](../assets/feature-dependency-context-menu-types.png)

A change made on a “Blocking” row is saved to the dependent task’s `blockedBy` entry, because that is where the dependency is stored. The “Blocking” list shows only the tasks this one still holds back; to change the type of a dependency that is already released, pick that task again from **Add “blocking”…** in the task context menu. A `gap` written in frontmatter in a form the lag dialog cannot express, such as `P1DT2H`, is shown in the menu as text and left unchanged.

### How blocking is evaluated

Each dependency holds back either the start or the finish of the dependent task, and is released when the blocking task reaches the point its `reltype` names:

| `reltype` | Holds back | Released when the blocking task |
| --- | --- | --- |
| `FINISHTOSTART` | Start | Is completed |
| `STARTTOSTART` | Start | Has started |
| `FINISHTOFINISH` | Finish | Is completed |
| `STARTTOFINISH` | Finish | Has started |

A blocking task counts as started once it has an in-progress status (by default, **In progress**) or a completed one. A blocking task with no status counts as not started.

A task is blocked while any dependency still holds back its start or its finish, and it blocks other work while it holds back at least one dependent task. `gap` data is preserved in frontmatter but does not change when a dependency is released.

![Task cards showing which tasks are blocked from starting or from finishing](../assets/feature-dependency-blocked-badges.png)

The generated **Not Blocked** view filters through Bases rather than through this evaluation: it hides a task until every blocking task is completed, whatever the `reltype`.

## Attachments

Attachments are files that belong to a task, such as a receipt, a scan or a PDF. They are stored as an ordered list of links in the task's `attachments` frontmatter property:

```yaml
attachments:
  - "[[Files/receipt.png]]"
  - "[[Files/invoice.pdf]]"
```

Each entry links to a file in the vault by its full path. If you rename or move an attachment or its folder, Obsidian updates the link in the format set in **Settings → Files and links → New link format**, which by default is the shortest path that identifies the file, such as `[[invoice.pdf]]`. TaskNotes finds the file either way. The property name follows the `attachments` field mapping, and the field can be used in Bases filters, formulas and columns like other list properties.

### Showing file names in a Bases table

TaskNotes views (Task List, Kanban, Calendar and task links in notes) name each attachment by its file, such as *invoice.pdf*. Obsidian's own table view shows the property as stored, so the `attachments` column lists full vault paths, except for links Obsidian has rewritten after a rename. To show file names in a table, add this formula to the `.base` file and show `formula.attachmentNames` as a column instead of `attachments`:

```yaml
formulas:
  attachmentNames: 'attachments.map(if(value.asFile(), value.asFile().asLink(value.asFile().name), value))'
```

Each name links to its file. A link to a file that no longer exists keeps its path, so it stays visible. If you renamed the `attachments` field mapping, use your property name, for example `note["files"]` instead of `attachments`. You can also create the formula from the table's **Properties** menu instead of editing the file, and give the column a display name such as *Attachments*.

### Managing attachments in the task modals

The **Attachments** field in the task creation and edit modals shows the task's attachments in order. From there you can:

- **Add from vault** to pick an existing file with fuzzy search. The picker only selects files; it does not create new ones.
- **Import file** to choose a file from your device, or drag files onto the field. Imported files are copied into the vault only when you save the task, into the folder set by Obsidian's **Default location for new attachments** setting (relative to the task note). If you cancel or discard the modal, nothing is written.
- Select a file name to open it in a new tab.
- Use the arrow buttons to change the order.
- Use the remove button to unlink a file from the task. Removing an attachment never deletes the file from the vault; delete it from Obsidian's file explorer if you no longer need it.

Files need a file extension, and their names can't contain `[`, `]`, `#` or `|`, because those characters would break the link. Rename such a file before attaching it. If saving fails, files that save had already copied in are moved to the trash, and they stay in the list waiting to be imported again.

All controls are buttons with labels, so they can be reached with the keyboard and used on touch devices. You can hide the field, or show it only in one of the modals, in [Modal Fields Settings](../settings/modal-fields.md).

### Attachment indicators

Task cards show a paperclip with the number of attachments next to their other badges. Calendar views show a paperclip after the title of task events, and the event tooltip includes the attachment count.

## Automation

### Auto-Archiving

TaskNotes can automatically archive tasks when they transition into a status that has auto-archiving enabled. This keeps completed work out of your active lists without requiring manual cleanup.

Configure auto-archiving per status from **Settings → TaskNotes → Properties → Status**. Each status card includes an **Auto-archive** toggle and a **Delay (minutes)** input (1–525,600 minutes, up to one year). When you turn the toggle on for a status, any task moved into that status is queued for archiving once the delay elapses. Moving the task to a different status before the timer expires cancels the pending archive automatically.

Recurring tasks are not auto-archived while their series is running, even in an auto-archive status. A series with a `COUNT` or `UNTIL` limit that has ended is archived like a regular task (see [When a series ends](recurring-tasks.md#when-a-series-ends)).

The auto-archive queue runs in the background and persists across plugin restarts. If TaskNotes was closed while an archive was pending, the task will be archived shortly after the plugin loads again as long as it still matches the configured status.

This automation is intended to keep active views focused without manual cleanup, while still preserving archived task history in your vault.

## File Management and Templates

TaskNotes supports configurable task folder locations, filename generation patterns, archive behavior, and body templates for newly created tasks.

These settings let you align task files with existing vault conventions (for example, date-based folders, project-based routing, or template-driven task note scaffolds).

For configuration details, see [Task Defaults](../settings/task-defaults.md).  
For template variables, see [Template Variables Reference](template-variables.md).

## Completing Tasks

You can record a task's completion — and choose the date it is recorded against — directly from the task context menu, without opening the task. Four actions are offered:

- **Completed today** — records today's date.
- **Completed on schedule** — records the task's scheduled date (for a recurring task, the scheduled date of the occurrence you clicked).
- **Completed on due date** — records the due date.
- **Completed on (pick date)** — opens a date picker and records the date you choose.

An action is disabled when the date it needs is not set — for example *Completed on schedule* on a task with no scheduled date — rather than silently falling back to another date. Recurring tasks also get a **Skip instance** action alongside these.

On a recurring task, the status control is labelled **Series status**: in the context menu, the status picker, the edit modal and the notice that follows. It sets the status of the whole series and records no occurrence, so choosing a completed status there does not complete today's occurrence. To complete or skip one occurrence, use **Mark complete or skip**. A [materialized occurrence note](recurring-tasks.md#materialized-occurrence-notes) has no rule of its own, so its control stays **Status** and completes that occurrence.

By default the actions are grouped under a single **Mark complete or skip** entry (**Mark complete** for non-recurring tasks). To show them directly in the menu instead — set off by dividers — turn off **Settings → TaskNotes → Appearance & interaction → Task cards → Group complete and skip actions in a submenu**.

![Completion actions grouped under a submenu (default)](../assets/feature-completion-date-actions.png)

With the submenu grouping turned off, the same actions appear directly in the menu:

![Completion actions shown flat in the menu](../assets/feature-completion-date-actions-flat.png)

## Repeating a Completed Task

For tasks that come back irregularly, **TaskNotes: Repeat current task** reuses the same note instead of creating a new one. Open the completed task's note and run the command from the command palette.

A confirmation appears **before any changes**. Cancel or dismiss it to leave the note unchanged. Confirming:

1. Unarchives the task, moving it back to the task folder if **Move archived tasks to folder** is enabled.
2. Saves its completion date in `complete_instances`, returns it to the default status and clears `completedDate`.
3. Resets body checkboxes if **Reset checkboxes on recurrence** is enabled.
4. Opens the task editor to choose new scheduled and due dates.

The previous scheduled and due dates stay unchanged until you save the editor. **Cancelling that editor does not undo the confirmed repeat.**

The history stores **distinct completion dates**, not every completion: repeating a task completed twice on the same date adds that date only once. A completed task without `completedDate` is reopened without adding a history entry. This history is available in frontmatter and Bases; the editor's completions calendar remains specific to recurring tasks.

Recurring tasks and materialized occurrence notes cannot be repeated with this command; they already have an occurrence workflow.

If a step fails, earlier changes are kept, not rolled back, and later steps are not attempted. Check the note before retrying: for example, reopening can fail after unarchiving, or a checkbox reset can fail after the task has reopened and saved its history. Archive moves follow the existing best-effort behavior: if the move fails, a notice appears and the task is still unarchived and repeated at its existing path.

## Recurring Tasks

TaskNotes recurring tasks use RFC 5545 RRule syntax with `DTSTART`, separate pattern definition from next occurrence scheduling, and support independent instance completion. When an individual recurrence needs its own checklist, time entries, or notes, you can create a materialized occurrence note from the task or calendar context menu.

For full behavior, examples, and edge cases, see [Recurring Tasks](recurring-tasks.md).

## Task Reminders

Task reminders support relative offsets from due/scheduled dates and absolute date-time reminders. You can add reminders from task modals, task cards, and context menus.

For full setup, data format, defaults, and UI behavior, see [Task Reminders](reminders.md).
