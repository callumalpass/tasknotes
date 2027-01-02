# Kanban View


The Kanban View displays tasks as cards organized in columns, where each column represents a distinct value of a grouped property.
Kanban emphasizes state transitions and drag operations over dense list scanning.

![Kanban View](../assets/views-kanban.png)

## Configuration

Kanban views are stored as `.base` files in `TaskNotes/Views/`. The `groupBy` property determines the column structure—each unique value becomes a column in the board. You can change view options directly in Obsidian without editing `.base` YAML by hand.

### Opening View Settings

1. Open the `.base` file containing your Kanban board.
2. On desktop or phone, click or tap the current view's name at the top left of the Base toolbar to open the view menu.
3. Choose the right arrow (**›**) on the right of the view you want to configure.

On desktop, you can also right-click the view name in the Base toolbar to open its view settings directly.

If TaskNotes options such as **Swim Lane**, **Hide Empty Columns**, or **Card layout** do not appear in the panel, check that the view uses **TaskNotes Kanban** (`type: tasknotesKanban` in YAML) rather than Obsidian's built-in **Kanban** layout (Obsidian 1.14+). Obsidian's native Kanban view has its own separate options (column width and card cover image settings) and does not include TaskNotes' Kanban options.

For more on Bases toolbars and view menus, see the [Obsidian Bases Views documentation](https://obsidian.md/help/bases/views).

### Core Settings (Bases)

Configure these from the Base toolbar at the top of the view. On desktop, **Sort**, **Group**, **Filter**, and **Properties** appear directly in the toolbar. On phones, **Results**, **Sort**, **Group**, and **Properties** are nested inside the **Display** menu (for example, **Display → Group** to set **Group by**).

- **Data source**: Select which files or folders to include in the view
- **Filter**: Define criteria to include or exclude specific tasks
- **Sort**: Specify the order of tasks within each column
- **Group by**: Required. Defines the property that creates columns (e.g., status, priority)
Choosing a stable `groupBy` field is the most important design decision. Frequent changes to this field create column churn and make historical comparisons harder.

### Kanban-Specific Options

Open the view settings panel (see [Opening View Settings](#opening-view-settings)) to configure these options in the UI without editing YAML. Make sure the view uses **TaskNotes Kanban** (`type: tasknotesKanban`), not Obsidian's built-in **Kanban** layout.

In YAML, put these options directly on the view, alongside `type`, `groupBy`, and `sort`. Existing settings nested under `config:` or `options:` remain supported; direct settings take precedence, followed by `config:` and then `options:`. TaskNotes does not rewrite existing files.

- **Swim Lane**: Optional property for horizontal grouping. Creates a two-dimensional layout where tasks are organized by both column (groupBy) and row (swimLane)
- **Column Width**: Controls the width of columns in pixels. Range: 200-500px. Default: 280px
- **Max Swimlane Height**: Caps each swimlane row before the task area scrolls. Range: 300-1200px. Default: 600px. Not applied on mobile (phones and tablets), where swimlanes grow to fit their cards
- **Hide Empty Columns**: When enabled, unpinned columns containing no tasks matching the view's filters are hidden
- **Pinned Columns**: Optional comma-separated list of column values that should stay visible even when empty. This is useful with **Hide Empty Columns** when each board needs a small stable subset of shared statuses or categories. Pinning is not a whitelist: other columns with matching tasks remain visible
- **WIP Limits**: Advanced JSON configuration for showing per-column work-in-progress limits in column headers
- **Hide Empty Swimlanes**: When enabled, swimlanes with no visible top-level cards are hidden. When disabled, all configured priority values appear as swimlanes, even if they have no cards or only contain hidden subtasks
- **Card layout**: Chooses the task card density for this board. **Default** uses the standard TaskNotes card layout. **Compact** uses a tighter card layout for denser boards
- **Show task description indicator**: Enabled by default. Disable to hide the icon indicating that a task has details, without changing its content or other indicators. In YAML, set `showDescriptionIndicator: false` on the view
- **Show items in multiple columns**: When enabled (default), tasks with multiple values in list properties (contexts, tags, projects) appear in each individual column. For example, a task with `contexts: [work, call]` appears in both the "work" and "call" columns. When disabled, tasks appear in a single combined column (e.g., "work, call")
- **Hide top-level subtasks**: When enabled, tasks whose Projects field links to another task in the current filtered board are hidden as standalone cards and remain available through the parent task's expanded subtasks
- **Column Order**: Managed automatically when dragging column headers. Stores custom column ordering
- **Swim Lane Order**: Managed automatically when dragging a swimlane's name bar. Can also be edited as JSON to pin swimlane rows in a stable order
A common setup is to keep one board grouped by status and another grouped by project or context, each in a separate `.base` file.

## Interface Layout

### Standard Layout

In standard mode, the Kanban board displays a horizontal row of columns. Each column corresponds to a unique value of the `groupBy` property.

When columns are grouped by Status (including a mapped status property), their backgrounds and borders use a subtle tint from the configured status colour. Swimlane column headers and cells use the same colour. Other grouping properties, unknown statuses and missing or unresolved colours keep the normal theme surface. Updating a status colour refreshes open boards.

Each column includes:
- A header showing the property value and task count
- A scrollable area containing task cards
- An add button that opens the TaskNotes creation modal with the column value filled in
- Drag-and-drop functionality for reordering columns or moving tasks between columns

### Swimlane Layout

When a `swimLane` property is configured, the board displays a grid layout. The horizontal axis represents columns (groupBy values), and the vertical axis represents swimlanes.

Each swimlane row includes:
- A two-row header above the cards. The task total sits below the name. Long names wrap on desktop and end in an ellipsis on mobile. Both stay in view as you scroll sideways. The header stays below the column headings while the swimlane is on screen. Use the chevron to collapse a swimlane. You can still drop a card on the header in the column you want
- An add button under each expanded column’s add button. It fills in both the column and swimlane values, even for a collapsed swimlane. On phones the buttons stay visible
- A count for each column below its column total. Counts remain visible when you collapse a column or swimlane. If several columns at the start are collapsed, the total shifts to make room for their counts

To pin swimlanes in a stable order, set the advanced `swimLaneOrder` option to a JSON object keyed by the swimlane property:

```yaml
swimLane: note.contexts
swimLaneOrder: '{"note.contexts":["transitcal","bill","cycles-research","astrolabe"]}'
```

Listed swimlane values render first in the configured order. Values not listed in `swimLaneOrder` render below them using the default order for status and priority swimlanes, or alphabetically for other properties. If `hideEmptySwimLanes` is disabled, listed values can remain visible even when no matching tasks are currently present. Priority swimlanes also include every configured priority, including priorities with no visible top-level cards.

To show WIP limits in column headers, set the advanced `wipLimits` option to a JSON object keyed by column value:

```yaml
wipLimits: '{"in-progress":5,"review":2}'
```

Task counts show as small rounded pills. Columns with limits display counts as `current/limit`. When the current count is above the configured limit, the pill uses the error color. In swimlane boards, the column header count is the total for that column across all swimlanes.

## Task Cards

Each task card displays information based on the visible properties configured in the Bases view. Standard task information includes title, priority, due date, and scheduled date.

Use the **Card layout** setting when a board needs a different density from other task views. Existing boards use **Default** unless `cardLayout: compact` is set in the view options.

To show checklist progress on cards, include `file.tasks` in the view `order` array.
For existing `.base` files, add this in YAML manually first; after it is in `order`, it appears in the Bases picker as `tasks`.

Click a card to open the task file for editing. Ctrl/Cmd-click or middle-click a card to open its note in a new tab. Right-click to access the context menu for task actions. Drag cards between columns or swimlane cells to update the task's properties.

## Column Operations

### Collapsing Columns

In a standard (non-swimlane) board, use the chevron button in a column header to collapse that column to a narrow strip. The strip keeps the column's status icon (when **Show status icon in column header only** is on) and shows its title vertically, reading from top to bottom; long titles are cut off with an ellipsis. Click it again, or focus the button and press Enter or Space, to expand it. You can still reorder collapsed columns or drop tasks onto them.

Right-click the chevron, or tap and hold it on a touch screen, for **Collapse all columns**, **Expand all columns**, and **Collapse other columns**, which keeps only that column open.

Collapsed columns are saved per view and grouping property in the `collapsedColumns` configuration of the `.base` file, so they stay collapsed after Obsidian restarts. Swimlane columns are unchanged.

### Reordering Columns

Drag column headers to reorder columns. The new order persists across sessions and is stored in the `columnOrder` configuration.

In swimlane mode, drag a swimlane's name bar to reorder rows. The new order persists across sessions and is stored in the `swimLaneOrder` configuration. Rows hidden by search or by **Hide Empty Swimlanes** keep their positions. As with a hand-written `swimLaneOrder`, saved rows stay visible as empty rows when **Hide Empty Swimlanes** is off. Row dragging needs a mouse; on touch devices, edit `swimLaneOrder` instead.

### Drag-and-Drop Tasks

Use a mouse to drag immediately, including on touchscreen laptops. With touch, hold a card or column header for 350 ms before dragging. Moving before the hold completes keeps normal scrolling; no input-mode setting is needed when switching between mouse and touch.

Drag task cards between columns to update the `groupBy` property value. In swimlane mode, dragging a task to a different cell updates both the `groupBy` and `swimLane` properties.

Dropping a recurring task on a status marked **Completed** completes the occurrence shown on its card, as its checkbox does, instead of setting the task to that status. The task moves on to its next date, and the notification offers **Undo**. Nothing else in the drop is applied, including a change of swimlane. If that occurrence has since been completed, skipped or rescheduled, for example on another device, the drop changes nothing and a notice says so. To change the task's own status, use the context menu or edit modal.

When grouping by a list property (contexts, tags, projects) with "Show items in multiple columns" enabled, dragging a task between columns modifies the list rather than replacing it. The source column's value is removed and the target column's value is added. For example, dragging a task from the "work" column to the "home" column changes `contexts: [work, call]` to `contexts: [call, home]`.
Drag operations write directly to task metadata, so consistent grouping values reduce ambiguity.

The add button at the bottom of a column, or in a swimlane's bar, keeps deterministic view filter defaults and fills in the grouped values for that location.

### Manual Reordering Within Columns

Kanban also supports drag-to-reorder within a column or swimlane cell when the view is sorted by the manual-order property. With the default field mapping, that property is `tasknotes_manual_order`.

To enable persistent manual ordering within Kanban columns:

```yaml
sort:
  - column: tasknotes_manual_order
    direction: DESC
```

Once the first sort criterion is the manual-order property, dragging a card within the same column updates stored frontmatter values so the new order persists across refreshes and sessions.

In swimlane mode, the reorder scope is a single cell, not the entire board. A reorder inside the "In Progress" column for the "High" swimlane only adjusts the tasks in that cell.

Important constraints:

- Manual drag-to-reorder only works when the view sort includes the manual-order property.
- Moving a card to a different column or swimlane still updates the grouped property values as usual.
- In filtered or partially visible columns, TaskNotes may also update hidden or filtered notes in the same reorder scope to preserve a stable persistent order.
- Large reorder operations may show a confirmation dialog before writing changes.

The default generated TaskNotes templates use manual-order sorting in places where drag-to-reorder should work immediately, such as relationship views and manual-order task lists.

## Performance Optimization

The Kanban view implements virtual scrolling for columns or swimlane cells containing 30 or more tasks. This optimization reduces memory usage by approximately 85% and maintains 60fps scrolling performance for columns with 200+ tasks.

Virtual scrolling activates automatically based on task count. No configuration is required.

## Example Configuration

A typical Kanban view `.base` file includes:

```yaml
views:
  - name: TaskNotes Kanban
    type: tasknotesKanban
    groupBy:
      property: status
      direction: ASC
    swimLane: priority
    swimLaneOrder: '{"priority":["high","normal","low"]}'
    columnWidth: 300
    hideEmptyColumns: true
    pinnedColumns: to-do, in-progress, done
    wipLimits: '{"in-progress":5}'
```

This configuration creates a Kanban board with:
- Columns based on task status
- Swimlanes based on task priority
- Priority swimlanes pinned in high, normal, low order
- 300px column width
- Empty unpinned columns hidden, while the to-do, in-progress, and done columns stay visible as drop targets
- A WIP limit of 5 tasks on the in-progress column

## Filtering and Sorting

Filtering and sorting are configured through the Bases toolbar, not through a separate FilterBar component. Use the **Filter** menu to define conditions based on task properties, and the **Sort** menu (**Display → Sort** on phones) to specify the order of tasks within each column.

## Keyboard Navigation

With the board focused, Left/Right or H/L moves task focus between populated, expanded columns. Up/Down or J/K moves through tasks. Press **?** for the shortcut reference. **Shift+H** opens the scheduled-date picker. See [Keyboard shortcuts](../views.md#keyboard-shortcuts) for the full list. Column collapse buttons also support Enter and Space.

Empty, unpinned columns start as compact drop-target rails unless hidden by **Hide empty columns**. Expand a rail with its chevron to create a task there. Explicit column collapse choices remain saved in the view; automatically compacting an empty column does not change its configuration. Columns adapt to the available width, with horizontal scrolling and a next-column peek on narrow boards.
