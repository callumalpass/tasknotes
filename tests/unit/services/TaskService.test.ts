/**
 * TaskService Unit Tests
 *
 * Tests for the core TaskService functionality including:
 * - Task creation with various scenarios
 * - Task property updates
 * - Status toggling and completion handling
 * - Time tracking operations
 * - Bulk task updates
 * - Task deletion
 * - Error handling and edge cases
 */

import { FileSystemFactory, PluginFactory, TaskFactory } from '../../helpers/mock-factories';
import { MockObsidian, TFile } from '../../helpers/obsidian-runtime';
import { TaskCreationData, TaskService } from '../../../src/services/TaskService';
import { TaskInfo, TimeEntry } from '../../../src/types';

// Mock external dependencies
jest.mock('../../../src/utils/dateUtils', () => {
  const actual = jest.requireActual('../../../src/utils/dateUtils');
  return {
    ...actual,
    getCurrentTimestamp: jest.fn(() => '2025-01-01T12:00:00Z'),
    getCurrentDateString: jest.fn(() => '2025-01-01')
  };
});

jest.mock('../../../src/utils/filenameGenerator', () => ({
  ...jest.requireActual('../../../src/utils/filenameGenerator'),
  generateTaskFilename: jest.fn((context) => `${context.title.toLowerCase().replace(/\s+/g, '-')}`),
  generateUniqueFilename: jest.fn((base) => base)
}));

jest.mock('../../../src/utils/helpers', () => ({
  ensureFolderExists: jest.fn().mockResolvedValue(undefined),
  calculateDefaultDate: jest.fn().mockImplementation((option: string) => {
    switch (option) {
      case 'today': return '2025-01-15';
      case 'tomorrow': return '2025-01-16';
      case 'next-week': return '2025-01-22';
      default: return undefined;
    }
  }),
  calculateDefaultDateTime: jest.fn().mockImplementation((option: string, time?: string) => {
    const dates: Record<string, string> = {
      today: '2025-01-15',
      tomorrow: '2025-01-16',
      'next-week': '2025-01-22'
    };
    const date = dates[option];
    return date && time && time !== 'none' ? `${date}T${time}` : date;
  }),
  addDTSTARTToRecurrenceRule: jest.fn((task: { recurrence?: string }) => task.recurrence ? `DTSTART:20250110T120000Z;${task.recurrence}` : null),
  updateDTSTARTInRecurrenceRule: jest.fn((rule: string) => rule),
  updateToNextScheduledOccurrence: jest.fn(),
  splitFrontmatterAndBody: jest.fn(() => ({ frontmatter: {}, body: '' })),
  resetMarkdownCheckboxes: jest.fn(() => ({ content: '', changed: false }))
}));

jest.mock('../../../src/utils/templateProcessor', () => ({
  processTemplate: jest.fn(() => ({
    frontmatter: {},
    body: 'Template content'
  })),
  mergeTemplateFrontmatter: jest.fn((base, template) => ({ ...base, ...template }))
}));

describe('TaskService', () => {
  let taskService: TaskService;
  let mockPlugin: any;

  beforeEach(() => {
    // Reset all mocks
    jest.clearAllMocks();
    MockObsidian.reset();

    // Create mock plugin with enhanced services
    mockPlugin = PluginFactory.createMockPlugin({
      statusManager: {
        isCompletedStatus: jest.fn((status) => status === 'done'),
        getCompletedStatuses: jest.fn(() => ['done', 'completed'])
      },
      getActiveTimeSession: jest.fn(),
      cacheManager: {
        updateTaskInfoInCache: jest.fn().mockResolvedValue(undefined),
        getTaskInfo: jest.fn(),
        clearCacheEntry: jest.fn()
      }
    });

    // Add getActiveFile method to workspace mock
    mockPlugin.app.workspace.getActiveFile = jest.fn().mockReturnValue(null);

    taskService = new TaskService(mockPlugin);
  });

  function getLastCreatedFrontmatter(): any {
    const createCalls = mockPlugin.app.vault.create.mock.calls;
    const content = createCalls[createCalls.length - 1]?.[1] as string;
    const match = content.match(/^---\n([\s\S]*?)\n?---/);
    if (!match) {
      throw new Error("Created task content did not include YAML frontmatter");
    }
    const result: Record<string, unknown> = {};
    const lines = match[1].split("\n");
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index];
      if (!line || line.startsWith(" ")) {
        continue;
      }

      const [key, ...valueParts] = line.split(":");
      const rawValue = valueParts.join(":").trim();
      if (!key) {
        continue;
      }

      if (!rawValue) {
        const values: string[] = [];
        while (lines[index + 1]?.startsWith("  - ")) {
          index += 1;
          values.push(lines[index].slice(4));
        }
        result[key] = values;
      } else if (rawValue === "true" || rawValue === "false") {
        result[key] = rawValue === "true";
      } else {
        result[key] = rawValue;
      }
    }
    return result;
  }

  describe('createTask', () => {
    it('should create a basic task with minimal data', async () => {
      const taskData: TaskCreationData = {
        title: 'Test Task'
      };

      const { file, taskInfo } = await taskService.createTask(taskData);

      expect(file).toBeInstanceOf(TFile);
      expect(taskInfo).toMatchObject({
        title: 'Test Task',
        status: 'open',
        priority: 'normal',
        archived: false
      });
      expect(taskInfo.path).toMatch(/test-task\.md$/);
      expect(taskInfo.id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      );
      expect(getLastCreatedFrontmatter().id).toBe(taskInfo.id);
      expect(taskInfo.dateCreated).toBe('2025-01-01T12:00:00Z');
      expect(taskInfo.dateModified).toBe('2025-01-01T12:00:00Z');
    });

    it('should not allow custom frontmatter to reuse another task ID', async () => {
      const { taskInfo } = await taskService.createTask({
        title: 'Copied Task',
        id: 'copied-task-id',
        customFrontmatter: { id: 'template-task-id' }
      });

      expect(taskInfo.id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      );
      expect(taskInfo.id).not.toBe('copied-task-id');
      expect(taskInfo.id).not.toBe('template-task-id');
      expect(getLastCreatedFrontmatter().id).toBe(taskInfo.id);
    });

    it('should preserve wikilinks in the task title while keeping the filename safe (#1733)', async () => {
      mockPlugin.settings.storeTitleInFilename = true;

      const { file, taskInfo } = await taskService.createTask({
        title: 'Buy milk from [[Lidl]]'
      });

      expect(file.path).toBe('Tasks/buy-milk-from-lidl.md');
      expect(taskInfo.title).toBe('Buy milk from [[Lidl]]');
      expect(mockPlugin.app.vault.create).toHaveBeenCalledWith(
        'Tasks/buy-milk-from-lidl.md',
        expect.stringContaining('title: Buy milk from [[Lidl]]')
      );
    });

    it('should create a task with all properties', async () => {
      const taskData: TaskCreationData = {
        title: 'Complex Task',
        status: 'in-progress',
        priority: 'high',
        due: '2025-01-15',
        scheduled: '2025-01-10',
        contexts: ['work', 'urgent'],
        timeEstimate: 120,
        recurrence: 'FREQ=DAILY;INTERVAL=1',
        details: 'Task description'
      };

      const { file, taskInfo } = await taskService.createTask(taskData);

      expect(taskInfo).toMatchObject({
        title: 'Complex Task',
        status: 'in-progress',
        priority: 'high',
        due: '2025-01-15',
        scheduled: '2025-01-10',
        contexts: ['work', 'urgent'],
        timeEstimate: 120,
        recurrence: 'DTSTART:20250110;FREQ=DAILY;INTERVAL=1'
      });
      // With default tag-based identification, task tag should be included
      expect(taskInfo.tags).toContain('task');
    });

    it('should handle default folder configuration', async () => {
      mockPlugin.settings.tasksFolder = 'Projects/Tasks';

      const taskData: TaskCreationData = {
        title: 'Folder Test Task'
      };

      await taskService.createTask(taskData);

      expect(mockPlugin.app.vault.create).toHaveBeenCalledWith(
        'Projects/Tasks/folder-test-task.md',
        expect.stringContaining('title: Folder Test Task')
      );
    });

    it('should apply template when configured', async () => {
      mockPlugin.settings.taskCreationDefaults.useBodyTemplate = true;
      mockPlugin.settings.taskCreationDefaults.bodyTemplate = 'templates/task-template.md';

      const mockTemplateFile = new TFile('templates/task-template.md');
      mockPlugin.app.vault.getAbstractFileByPath.mockReturnValue(mockTemplateFile);
      mockPlugin.app.vault.read.mockResolvedValue('Template content with {{title}}');

      const taskData: TaskCreationData = {
        title: 'Template Task',
        details: 'Custom details'
      };

      await taskService.createTask(taskData);

      expect(mockPlugin.app.vault.read).toHaveBeenCalledWith(mockTemplateFile);
    });

    it.each([undefined, 'inline-conversion', 'modal-inline-creation'] as const)(
      'preserves date-like current note paths for %s creation (#2335)', async (creationContext) => {
        mockPlugin.settings.tasksFolder = '{{currentNotePath}}/YYYY/{{currentNoteTitle}}';
        mockPlugin.settings.inlineTaskConvertFolder = mockPlugin.settings.tasksFolder;
        const file = new TFile('AMM-01/AMM-01.md');
        file.parent = { path: 'AMM-01' } as any;
        mockPlugin.app.workspace.getActiveFile.mockReturnValue(file);

        await taskService.createTask({ title: 'Literal Path', creationContext });

        expect(mockPlugin.app.vault.create).toHaveBeenCalledWith(
          `AMM-01/${new Date().getFullYear()}/AMM-01/literal-path.md`,
          expect.any(String)
        );
      }
    );

    it('should handle inline conversion context with currentNotePath variable', async () => {
      mockPlugin.settings.inlineTaskConvertFolder = 'Tasks/{{currentNotePath}}';

      const mockCurrentFile = new TFile('Projects/MyProject/note.md');
      mockCurrentFile.parent = { path: 'Projects/MyProject' } as any;
      mockPlugin.app.workspace.getActiveFile.mockReturnValue(mockCurrentFile);

      const taskData: TaskCreationData = {
        title: 'Inline Task',
        creationContext: 'inline-conversion'
      };

      await taskService.createTask(taskData);

      expect(mockPlugin.app.vault.create).toHaveBeenCalledWith(
        'Tasks/Projects/MyProject/inline-task.md',
        expect.stringContaining('title: Inline Task')
      );
    });

    it('should handle inline conversion context without currentNotePath variable', async () => {
      mockPlugin.settings.inlineTaskConvertFolder = 'InlineTasks';

      const taskData: TaskCreationData = {
        title: 'Simple Inline Task',
        creationContext: 'inline-conversion'
      };

      await taskService.createTask(taskData);

      expect(mockPlugin.app.vault.create).toHaveBeenCalledWith(
        'InlineTasks/simple-inline-task.md',
        expect.stringContaining('title: Simple Inline Task')
      );
    });

    it('should handle inline conversion context with currentNotePath when no active file', async () => {
      mockPlugin.settings.inlineTaskConvertFolder = 'Tasks/{{currentNotePath}}';
      mockPlugin.app.workspace.getActiveFile.mockReturnValue(null);

      const taskData: TaskCreationData = {
        title: 'No File Context Task',
        creationContext: 'inline-conversion'
      };

      await taskService.createTask(taskData);

      expect(mockPlugin.app.vault.create).toHaveBeenCalledWith(
        'Tasks//no-file-context-task.md',
        expect.stringContaining('title: No File Context Task')
      );
    });

    it('should handle inline conversion context with currentNotePath when file has no parent', async () => {
      mockPlugin.settings.inlineTaskConvertFolder = 'Tasks/{{currentNotePath}}';

      const mockCurrentFile = new TFile('note.md');
      // Don't set parent - this will be undefined
      mockPlugin.app.workspace.getActiveFile.mockReturnValue(mockCurrentFile);

      const taskData: TaskCreationData = {
        title: 'Root File Task',
        creationContext: 'inline-conversion'
      };

      await taskService.createTask(taskData);

      expect(mockPlugin.app.vault.create).toHaveBeenCalledWith(
        'Tasks//root-file-task.md',
        expect.stringContaining('title: Root File Task')
      );
    });

    it('should handle inline conversion context with currentNoteTitle variable', async () => {
      mockPlugin.settings.inlineTaskConvertFolder = 'Tasks/{{currentNoteTitle}}';

      const mockCurrentFile = new TFile('Projects/MyProject/HAB NB 1.md');
      Object.defineProperty(mockCurrentFile, 'basename', { value: 'HAB NB 1', writable: false });
      mockPlugin.app.workspace.getActiveFile.mockReturnValue(mockCurrentFile);

      const taskData: TaskCreationData = {
        title: 'Task in note specific folder',
        creationContext: 'inline-conversion'
      };

      await taskService.createTask(taskData);

      expect(mockPlugin.app.vault.create).toHaveBeenCalledWith(
        'Tasks/HAB NB 1/task-in-note-specific-folder.md',
        expect.stringContaining('title: Task in note specific folder')
      );
    });

    it('should handle inline conversion context with both currentNotePath and currentNoteTitle variables', async () => {
      mockPlugin.settings.inlineTaskConvertFolder = '{{currentNotePath}}/{{currentNoteTitle}}';

      const mockCurrentFile = new TFile('Projects/MyProject/HAB NB 1.md');
      Object.defineProperty(mockCurrentFile, 'basename', { value: 'HAB NB 1', writable: false });
      mockCurrentFile.parent = { path: 'Projects/MyProject' } as any;
      mockPlugin.app.workspace.getActiveFile.mockReturnValue(mockCurrentFile);

      const taskData: TaskCreationData = {
        title: 'Combined template task',
        creationContext: 'inline-conversion'
      };

      await taskService.createTask(taskData);

      expect(mockPlugin.app.vault.create).toHaveBeenCalledWith(
        'Projects/MyProject/HAB NB 1/combined-template-task.md',
        expect.stringContaining('title: Combined template task')
      );
    });

    it('should handle inline conversion context with currentNoteTitle when no active file', async () => {
      mockPlugin.settings.inlineTaskConvertFolder = 'Tasks/{{currentNoteTitle}}';
      mockPlugin.app.workspace.getActiveFile.mockReturnValue(null);

      const taskData: TaskCreationData = {
        title: 'No active file task',
        creationContext: 'inline-conversion'
      };

      await taskService.createTask(taskData);

      expect(mockPlugin.app.vault.create).toHaveBeenCalledWith(
        'Tasks//no-active-file-task.md',
        expect.stringContaining('title: No active file task')
      );
    });

    // Issue #1334: Support {{currentNotePath}} for modal-inline-creation context (Create new inline task command)
    // The 'Create New Inline Task' command now uses 'modal-inline-creation' context (fixed in #1424)
    // to distinguish it from 'manual-creation' (Create New Task command).
    it('should handle modal-inline-creation context with currentNotePath variable (#1334)', async () => {
      // modal-inline-creation uses inlineTaskConvertFolder with variable support
      mockPlugin.settings.inlineTaskConvertFolder = 'Tasks/{{currentNotePath}}';

      const mockCurrentFile = new TFile('Projects/MyProject/note.md');
      mockCurrentFile.parent = { path: 'Projects/MyProject' } as any;
      mockPlugin.app.workspace.getActiveFile.mockReturnValue(mockCurrentFile);

      const taskData: TaskCreationData = {
        title: 'Modal Inline Task',
        creationContext: 'modal-inline-creation' // Create New Inline Task command uses this
      };

      await taskService.createTask(taskData);

      // modal-inline-creation respects inlineTaskConvertFolder with {{currentNotePath}}
      expect(mockPlugin.app.vault.create).toHaveBeenCalledWith(
        'Tasks/Projects/MyProject/modal-inline-task.md',
        expect.stringContaining('title: Modal Inline Task')
      );
    });

    // Issue #1424: Create New Task command should use default task folder (tasksFolder), not inlineTaskConvertFolder
    // The "Create New Task" command (via TaskCreationModal) should create tasks in the configured default folder,
    // NOT in the active folder. Fixed by introducing 'modal-inline-creation' context for Create New Inline Task.
    //
    // The distinction:
    // - "Create New Task" command: Uses 'manual-creation' -> tasksFolder (default task folder setting)
    // - "Create New Inline Task" command: Uses 'modal-inline-creation' -> inlineTaskConvertFolder with {{currentNotePath}} support
    // - Checkbox conversion: Uses 'inline-conversion' -> inlineTaskConvertFolder with {{currentNotePath}} support
    it('should use default task folder for Create New Task command, not inlineTaskConvertFolder (#1424)', async () => {
      // Configure both folders - this is the scenario described in the bug
      mockPlugin.settings.tasksFolder = 'TaskNotes/Tasks';  // Default folder setting
      mockPlugin.settings.inlineTaskConvertFolder = '{{currentNotePath}}';  // Inline conversion setting

      // User has a note open somewhere else
      const mockCurrentFile = new TFile('Projects/MyProject/meeting-notes.md');
      mockCurrentFile.parent = { path: 'Projects/MyProject' } as any;
      mockPlugin.app.workspace.getActiveFile.mockReturnValue(mockCurrentFile);

      // TaskCreationModal (Create New Task command) sets creationContext: 'manual-creation'
      const taskData: TaskCreationData = {
        title: 'Buy groceries',
        creationContext: 'manual-creation'
      };

      await taskService.createTask(taskData);

      // FIXED: Now correctly creates in 'TaskNotes/Tasks/buy-groceries.md' (default folder)
      // Previously incorrectly created in 'Projects/MyProject/buy-groceries.md' (active folder)
      expect(mockPlugin.app.vault.create).toHaveBeenCalledWith(
        'TaskNotes/Tasks/buy-groceries.md',
        expect.stringContaining('title: Buy groceries')
      );
    });

    it('should resolve current note variables in the default task folder for manual creation (#1541)', async () => {
      mockPlugin.settings.tasksFolder = '{{currentNotePath}}';

      const mockCurrentFile = new TFile('Projects/MyProject/meeting-notes.md');
      mockCurrentFile.parent = { path: 'Projects/MyProject' } as any;
      mockPlugin.app.workspace.getActiveFile.mockReturnValue(mockCurrentFile);

      const taskData: TaskCreationData = {
        title: 'Current folder task',
        creationContext: 'manual-creation'
      };

      await taskService.createTask(taskData);

      expect(mockPlugin.app.vault.create).toHaveBeenCalledWith(
        'Projects/MyProject/current-folder-task.md',
        expect.stringContaining('title: Current folder task')
      );
    });

    // Additional test to clarify the expected behavior difference between command types
    it('should still use inlineTaskConvertFolder for inline-conversion context (#1424)', async () => {
      // Configure both folders
      mockPlugin.settings.tasksFolder = 'TaskNotes/Tasks';  // Default folder setting
      mockPlugin.settings.inlineTaskConvertFolder = '{{currentNotePath}}';  // Inline conversion setting

      // User has a note open
      const mockCurrentFile = new TFile('Projects/MyProject/meeting-notes.md');
      mockCurrentFile.parent = { path: 'Projects/MyProject' } as any;
      mockPlugin.app.workspace.getActiveFile.mockReturnValue(mockCurrentFile);

      // Inline conversion (checkbox to task) sets creationContext: 'inline-conversion'
      const taskData: TaskCreationData = {
        title: 'Review proposal',
        creationContext: 'inline-conversion'
      };

      await taskService.createTask(taskData);

      // Inline conversion SHOULD use inlineTaskConvertFolder with {{currentNotePath}}
      expect(mockPlugin.app.vault.create).toHaveBeenCalledWith(
        'Projects/MyProject/review-proposal.md',
        expect.stringContaining('title: Review proposal')
      );
    });

    // Test for modal-inline-creation context (Create New Inline Task command)
    it('should use inlineTaskConvertFolder for modal-inline-creation context (#1424)', async () => {
      // Configure both folders
      mockPlugin.settings.tasksFolder = 'TaskNotes/Tasks';  // Default folder setting
      mockPlugin.settings.inlineTaskConvertFolder = '{{currentNotePath}}';  // Inline conversion setting

      // User has a note open
      const mockCurrentFile = new TFile('Projects/MyProject/meeting-notes.md');
      mockCurrentFile.parent = { path: 'Projects/MyProject' } as any;
      mockPlugin.app.workspace.getActiveFile.mockReturnValue(mockCurrentFile);

      // Create New Inline Task command sets creationContext: 'modal-inline-creation'
      const taskData: TaskCreationData = {
        title: 'Follow up on meeting',
        creationContext: 'modal-inline-creation'
      };

      await taskService.createTask(taskData);

      // modal-inline-creation uses inlineTaskConvertFolder with {{currentNotePath}}
      expect(mockPlugin.app.vault.create).toHaveBeenCalledWith(
        'Projects/MyProject/follow-up-on-meeting.md',
        expect.stringContaining('title: Follow up on meeting')
      );
    });

    it('should handle project template variables correctly by extracting basenames from wikilinks', async () => {
      mockPlugin.settings.tasksFolder = 'projects/{{context}}/{{project}}/tasks';

      // Mock metadataCache to resolve project links
      const mockFile = { basename: 'testProject Root' };
      mockPlugin.app.metadataCache.getFirstLinkpathDest = jest.fn().mockReturnValue(mockFile);

      const taskData: TaskCreationData = {
        title: 'Test Task with Project Link',
        contexts: ['testContext'],
        projects: ['[[projects/testContext/testProject/testProject Root]]']
      };

      await taskService.createTask(taskData);

      expect(mockPlugin.app.vault.create).toHaveBeenCalledWith(
        'projects/testContext/testProject Root/tasks/test-task-with-project-link.md',
        expect.stringContaining('title: Test Task with Project Link')
      );
    });

    it('should handle project template variables with pipe syntax correctly', async () => {
      mockPlugin.settings.tasksFolder = 'projects/{{project}}/tasks';

      const taskData: TaskCreationData = {
        title: 'Test Task with Pipe Syntax',
        projects: ['[[long/path/to/project|Display Name]]']
      };

      await taskService.createTask(taskData);

      expect(mockPlugin.app.vault.create).toHaveBeenCalledWith(
        'projects/Display Name/tasks/test-task-with-pipe-syntax.md',
        expect.stringContaining('title: Test Task with Pipe Syntax')
      );
    });

    it('should handle project template variables for non-wikilink projects', async () => {
      mockPlugin.settings.tasksFolder = 'projects/{{project}}/tasks';

      const taskData: TaskCreationData = {
        title: 'Test Task with Simple Project',
        projects: ['Simple Project Name']
      };

      await taskService.createTask(taskData);

      expect(mockPlugin.app.vault.create).toHaveBeenCalledWith(
        'projects/Simple Project Name/tasks/test-task-with-simple-project.md',
        expect.stringContaining('title: Test Task with Simple Project')
      );
    });

    it('should validate required fields', async () => {
      await expect(taskService.createTask({ title: '' })).rejects.toThrow('Title is required');
      await expect(taskService.createTask({ title: '   ' })).rejects.toThrow('Title is required');
    });

    it('should accept long titles without error', async () => {
      const longTitle = 'A'.repeat(201);
      const result = await taskService.createTask({ title: longTitle });
      expect(result.taskInfo.title).toBe(longTitle);
    });

    it('should ensure task tag is included when using tag-based identification', async () => {
      // Ensure we're using tag-based identification (default)
      mockPlugin.settings.taskIdentificationMethod = 'tag';

      const taskData: TaskCreationData = {
        title: 'Tag Test Task',
        tags: ['custom', 'tags']
      };

      const { taskInfo } = await taskService.createTask(taskData);

      expect(taskInfo.tags).toEqual(['task', 'custom', 'tags']);
    });

    it('should normalize spaced tags before writing frontmatter (#1962)', async () => {
      mockPlugin.settings.taskIdentificationMethod = 'tag';

      const { taskInfo } = await taskService.createTask({
        title: 'Spaced Tag Task',
        tags: ['abc xyz', '#multi   word']
      });

      const fmArg = getLastCreatedFrontmatter();
      expect(fmArg.tags).toEqual(['task', 'abc-xyz', 'multi-word']);
      expect(taskInfo.tags).toEqual(['task', 'abc-xyz', 'multi-word']);
    });

    it('should use property-based identification when configured', async () => {
      // Configure property-based identification
      mockPlugin.settings.taskIdentificationMethod = 'property';
      mockPlugin.settings.taskPropertyName = 'category';
      mockPlugin.settings.taskPropertyValue = '[[Tasks]]';

      const taskData: TaskCreationData = {
        title: 'Property Test Task',
        tags: ['custom', 'tags']
      };

      const { taskInfo } = await taskService.createTask(taskData);

      // Should NOT include task tag in tags array
      expect(taskInfo.tags).toEqual(['custom', 'tags']);
    });

    it('should not add task tag when using property identification with no custom tags', async () => {
      // Configure property-based identification
      mockPlugin.settings.taskIdentificationMethod = 'property';
      mockPlugin.settings.taskPropertyName = 'type';
      mockPlugin.settings.taskPropertyValue = 'task';

      const taskData: TaskCreationData = {
        title: 'Property No Tags Test',
        // No tags provided
      };

      const { taskInfo } = await taskService.createTask(taskData);

      // Should have empty tags array (no task tag added)
      expect(taskInfo.tags).toEqual([]);
    });

    it('should keep tags as an array when the task identifier property is tags (#1156)', async () => {
      mockPlugin.settings.taskIdentificationMethod = 'property';
      mockPlugin.settings.taskPropertyName = 'tags';
      mockPlugin.settings.taskPropertyValue = 'task';

      const { taskInfo } = await taskService.createTask({
        title: 'Tags Property Identifier Task',
        tags: ['work']
      });

      const fmArg = getLastCreatedFrontmatter();
      expect(fmArg.tags).toEqual(['work', 'task']);
      expect(taskInfo.tags).toEqual(['work', 'task']);
    });

    it('should write the identifier tag when tags property identification has no custom tags (#1156)', async () => {
      mockPlugin.settings.taskIdentificationMethod = 'property';
      mockPlugin.settings.taskPropertyName = 'tags';
      mockPlugin.settings.taskPropertyValue = 'task';

      const { taskInfo } = await taskService.createTask({
        title: 'Tags Property Identifier Only Task'
      });

      const fmArg = getLastCreatedFrontmatter();
      expect(fmArg.tags).toEqual(['task']);
      expect(taskInfo.tags).toEqual(['task']);
    });

    it('should handle template processing errors gracefully', async () => {
      mockPlugin.settings.taskCreationDefaults.useBodyTemplate = true;
      mockPlugin.settings.taskCreationDefaults.bodyTemplate = 'nonexistent-template.md';

      mockPlugin.app.vault.getAbstractFileByPath.mockReturnValue(null);

      const taskData: TaskCreationData = {
        title: 'Template Error Task'
      };

      // Should not throw, but should log warning
      const { taskInfo } = await taskService.createTask(taskData);
      expect(taskInfo.title).toBe('Template Error Task');
    });

    it('should emit task creation event', async () => {
      const taskData: TaskCreationData = {
        title: 'Event Test Task'
      };

      await taskService.createTask(taskData);

      expect(mockPlugin.emitter.trigger).toHaveBeenCalledWith('task-updated', {
        path: expect.stringMatching(/event-test-task\.md$/),
        updatedTask: expect.objectContaining({ title: 'Event Test Task' })
      });
    });

    it('should update cache proactively', async () => {
      const taskData: TaskCreationData = {
        title: 'Cache Test Task'
      };

      const { taskInfo } = await taskService.createTask(taskData);

      expect(mockPlugin.cacheManager.updateTaskInfoInCache).toHaveBeenCalledWith(
        taskInfo.path,
        taskInfo
      );
    });

    it('should coerce boolean-like property value to boolean true in frontmatter when using property identification', async () => {
      // Configure property-based identification with boolean-like string
      mockPlugin.settings.taskIdentificationMethod = 'property';
      mockPlugin.settings.taskPropertyName = 'isTask';
      mockPlugin.settings.taskPropertyValue = 'true';

      await taskService.createTask({ title: 'Boolean Property Task' });

      const fmArg = getLastCreatedFrontmatter();
      expect(typeof fmArg.isTask).toBe('boolean');
      expect(fmArg.isTask).toBe(true);
    });

    it('should coerce boolean-like property value to boolean false in frontmatter when using property identification', async () => {
      // Configure property-based identification with boolean-like string
      mockPlugin.settings.taskIdentificationMethod = 'property';
      mockPlugin.settings.taskPropertyName = 'isTask';
      mockPlugin.settings.taskPropertyValue = 'false';

      await taskService.createTask({ title: 'Boolean Property False Task' });

      const fmArg = getLastCreatedFrontmatter();
      expect(typeof fmArg.isTask).toBe('boolean');
      expect(fmArg.isTask).toBe(false);
    });

    it('should write boolean status "true" as boolean true in frontmatter', async () => {
      const taskData: TaskCreationData = {
        title: 'Boolean Status Task',
        status: 'true'
      };

      await taskService.createTask(taskData);

      const fmArg = getLastCreatedFrontmatter();
      expect(typeof fmArg.status).toBe('boolean');
      expect(fmArg.status).toBe(true);
    });

    it('should write boolean status "false" as boolean false in frontmatter', async () => {
      const taskData: TaskCreationData = {
        title: 'Boolean Status False Task',
        status: 'false'
      };

      await taskService.createTask(taskData);

      const fmArg = getLastCreatedFrontmatter();
      expect(typeof fmArg.status).toBe('boolean');
      expect(fmArg.status).toBe(false);
    });

    it('should write regular status values as strings in frontmatter', async () => {
      const taskData: TaskCreationData = {
        title: 'Regular Status Task',
        status: 'in-progress'
      };

      await taskService.createTask(taskData);

      const fmArg = getLastCreatedFrontmatter();
      expect(typeof fmArg.status).toBe('string');
      expect(fmArg.status).toBe('in-progress');
    });


  });

  describe('toggleStatus', () => {
    it('should toggle from open to completed status', async () => {
      const task = TaskFactory.createTask({ status: 'open' });

      const result = await taskService.toggleStatus(task);

      expect(result.status).toBe('done');
    });

    it('should toggle from completed to open status', async () => {
      const task = TaskFactory.createTask({ status: 'done' });
      mockPlugin.statusManager.isCompletedStatus.mockReturnValue(true);

      const result = await taskService.toggleStatus(task);

      expect(result.status).toBe('open');
    });

    it('should use first completed status when toggling to completed', async () => {
      const task = TaskFactory.createTask({ status: 'open' });
      mockPlugin.statusManager.getCompletedStatuses.mockReturnValue(['completed', 'done']);

      const result = await taskService.toggleStatus(task);

      expect(result.status).toBe('completed');
    });

    it('should handle missing completed statuses gracefully', async () => {
      const task = TaskFactory.createTask({ status: 'open' });
      mockPlugin.statusManager.getCompletedStatuses.mockReturnValue([]);

      const result = await taskService.toggleStatus(task);

      expect(result.status).toBe('done'); // fallback
    });
  });

  describe('updateProperty', () => {
    let task: TaskInfo;
    let mockFile: TFile;

    beforeEach(() => {
      task = TaskFactory.createTask();
      mockFile = new TFile(task.path);
      mockPlugin.app.vault.getAbstractFileByPath.mockReturnValue(mockFile);
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(task);
    });

    it('should update a single property', async () => {
      const result = await taskService.updateProperty(task, 'priority', 'high');

      expect(result.priority).toBe('high');
      expect(result.dateModified).toBe('2025-01-01T12:00:00Z');
    });

    it('should handle status updates with completion date for non-recurring tasks', async () => {
      const nonRecurringTask = TaskFactory.createTask({ recurrence: undefined });

      const result = await taskService.updateProperty(nonRecurringTask, 'status', 'done');

      expect(result.status).toBe('done');
      expect(result.completedDate).toBe('2025-01-01');
    });

    it('should not set completion date for recurring tasks', async () => {
      const recurringTask = TaskFactory.createTask({ recurrence: 'FREQ=DAILY' });
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(recurringTask);

      const result = await taskService.updateProperty(recurringTask, 'status', 'done');

      expect(result.status).toBe('done');
      expect(result.completedDate).toBeUndefined();
    });

    it('should clear completion date when marking as incomplete', async () => {
      const completedTask = TaskFactory.createTask({
        status: 'done',
        completedDate: '2025-01-01'
      });

      const result = await taskService.updateProperty(completedTask, 'status', 'open');

      expect(result.status).toBe('open');
      expect(result.completedDate).toBeUndefined();
    });

    it('should record an explicit completion date on a non-recurring status completion', async () => {
      const nonRecurringTask = TaskFactory.createTask({ recurrence: undefined });
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(nonRecurringTask);

      const result = await taskService.updateProperty(nonRecurringTask, 'status', 'done', {
        completionDate: '2025-05-20',
      });

      expect(result.status).toBe('done');
      expect(result.completedDate).toBe('2025-05-20');
    });

    it('should record a chosen completion date for an undated non-recurring task', async () => {
      const undatedTask = TaskFactory.createTask({
        recurrence: undefined,
        scheduled: undefined,
        due: undefined,
      });
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(undatedTask);

      const result = await taskService.updateProperty(undatedTask, 'status', 'done', {
        completionDate: '2025-04-15',
      });

      expect(result.status).toBe('done');
      expect(result.completedDate).toBe('2025-04-15');
    });

    it('should default the completion date to today when none is provided', async () => {
      const nonRecurringTask = TaskFactory.createTask({ recurrence: undefined });
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(nonRecurringTask);

      const result = await taskService.updateProperty(nonRecurringTask, 'status', 'done');

      expect(result.completedDate).toBe('2025-01-01'); // mocked today, unchanged
    });

    it('should ignore an explicit completion date for recurring tasks', async () => {
      const recurringTask = TaskFactory.createTask({ recurrence: 'FREQ=DAILY' });
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(recurringTask);

      const result = await taskService.updateProperty(recurringTask, 'status', 'done', {
        completionDate: '2025-05-20',
      });

      expect(result.completedDate).toBeUndefined();
    });

    // #2691: scheduled-anchored native moves keep their rule identity and leave recorded
    // instances intact; unmarked scheduled-anchored moves (e.g. Google-synced) clear only
    // the landing day; completion-anchored moves still clear instances on or after the new date.
    it('preserves recorded instances when moving a native scheduled-anchored recurring task', async () => {
      const recurringTask = TaskFactory.createTask({
        recurrence: 'FREQ=WEEKLY',
        scheduled: '2026-06-09',
        complete_instances: ['2026-06-02', '2026-05-26'],
        skipped_instances: ['2026-06-16'],
      });
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(recurringTask);
      const confirm = jest.fn(async () => true);

      const result = await taskService.updateProperty(recurringTask, 'scheduled', '2026-06-02', {
        confirmClearInstances: confirm,
      });

      expect(result.recurrence_original_date).toBe('2026-06-09');
      expect(result.complete_instances).toEqual(['2026-06-02', '2026-05-26']);
      expect(result.skipped_instances).toEqual(['2026-06-16']);
      expect(confirm).not.toHaveBeenCalled();
    });

    it('removes the rescheduled landing day from complete_instances for an unmarked recurring task', async () => {
      const recurringTask = TaskFactory.createTask({
        recurrence: 'FREQ=WEEKLY',
        scheduled: '2026-06-09',
        googleCalendarEventId: 'gcal-1',
        complete_instances: ['2026-06-02', '2026-05-26'],
        skipped_instances: ['2026-06-16'],
      });
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(recurringTask);

      const result = await taskService.updateProperty(recurringTask, 'scheduled', '2026-06-02');

      expect(result.complete_instances).toEqual(['2026-05-26']);
      expect(result.skipped_instances).toEqual(['2026-06-16']);
    });

    it('removes the rescheduled landing day from skipped_instances for an unmarked recurring task', async () => {
      const recurringTask = TaskFactory.createTask({
        recurrence: 'FREQ=WEEKLY',
        scheduled: '2026-06-09',
        googleCalendarEventId: 'gcal-1',
        complete_instances: [],
        skipped_instances: ['2026-06-02'],
      });
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(recurringTask);

      const result = await taskService.updateProperty(recurringTask, 'scheduled', '2026-06-02');

      expect(result.skipped_instances).toEqual([]);
    });

    it('ignores the time component when matching the rescheduled landing day', async () => {
      const recurringTask = TaskFactory.createTask({
        recurrence: 'FREQ=WEEKLY',
        scheduled: '2026-06-09',
        googleCalendarEventId: 'gcal-1',
        complete_instances: ['2026-06-02'],
        skipped_instances: [],
      });
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(recurringTask);

      const result = await taskService.updateProperty(
        recurringTask,
        'scheduled',
        '2026-06-02T09:30'
      );

      expect(result.complete_instances).toEqual([]);
    });

    it('preserves recurring history for an unchanged scheduled value', async () => {
      const recurringTask = TaskFactory.createTask({
        recurrence: 'FREQ=WEEKLY',
        scheduled: '2026-06-12T09:00',
        complete_instances: ['2026-06-12', '2026-06-19'],
        skipped_instances: ['2026-06-26'],
      });
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(recurringTask);
      const confirm = jest.fn(async () => true);

      const result = await taskService.updateProperty(
        recurringTask,
        'scheduled',
        '2026-06-12T09:00',
        { confirmClearInstances: confirm }
      );

      expect(result.complete_instances).toEqual(['2026-06-12', '2026-06-19']);
      expect(result.skipped_instances).toEqual(['2026-06-26']);
      expect(confirm).not.toHaveBeenCalled();
    });

    it('preserves recurring history when only the scheduled time changes', async () => {
      const recurringTask = TaskFactory.createTask({
        recurrence: 'FREQ=WEEKLY',
        scheduled: '2026-06-12T09:00',
        complete_instances: ['2026-06-12', '2026-06-19'],
        skipped_instances: ['2026-06-26'],
      });
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(recurringTask);
      const confirm = jest.fn(async () => true);

      const result = await taskService.updateProperty(
        recurringTask,
        'scheduled',
        '2026-06-12T10:00',
        { confirmClearInstances: confirm }
      );

      expect(result.scheduled).toBe('2026-06-12T10:00');
      expect(result.complete_instances).toEqual(['2026-06-12', '2026-06-19']);
      expect(result.skipped_instances).toEqual(['2026-06-26']);
      expect(confirm).not.toHaveBeenCalled();
    });

    it('clears only the landing day for an unmarked scheduled-anchored task, keeping earlier and later history', async () => {
      const recurringTask = TaskFactory.createTask({
        recurrence: 'FREQ=WEEKLY',
        scheduled: '2026-06-12',
        googleCalendarEventId: 'gcal-1',
        complete_instances: ['2026-05-29', '2026-06-05'],
        skipped_instances: ['2026-06-19'],
      });
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(recurringTask);

      const result = await taskService.updateProperty(recurringTask, 'scheduled', '2026-06-05');

      expect(result.complete_instances).toEqual(['2026-05-29']);
      expect(result.skipped_instances).toEqual(['2026-06-19']);
    });

    it('clears an off-schedule completion/skip recorded on or after the rescheduled date for completion-anchored tasks, keeping older history', async () => {
      // Off-schedule completion (06-08) + later skip (06-19), reschedule back to 06-05:
      // completion-anchored tasks keep the ">= new date" rule while preserving older 05-29 history.
      const recurringTask = TaskFactory.createTask({
        recurrence: 'FREQ=WEEKLY',
        recurrence_anchor: 'completion',
        scheduled: '2026-06-12',
        complete_instances: ['2026-05-29', '2026-06-08'],
        skipped_instances: ['2026-06-19'],
      });
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(recurringTask);

      const result = await taskService.updateProperty(recurringTask, 'scheduled', '2026-06-05');

      expect(result.complete_instances).toEqual(['2026-05-29']);
      expect(result.skipped_instances).toEqual([]);
    });

    it('leaves complete/skipped instances untouched when nothing is on or after the rescheduled date', async () => {
      const recurringTask = TaskFactory.createTask({
        recurrence: 'FREQ=WEEKLY',
        scheduled: '2026-06-09',
        complete_instances: ['2026-06-02'],
        skipped_instances: ['2026-05-26'],
      });
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(recurringTask);

      const result = await taskService.updateProperty(recurringTask, 'scheduled', '2026-06-16');

      expect(result.complete_instances).toEqual(['2026-06-02']);
      expect(result.skipped_instances).toEqual(['2026-05-26']);
    });

    it('does not touch instances for a non-recurring reschedule', async () => {
      const nonRecurring = TaskFactory.createTask({
        recurrence: undefined,
        scheduled: '2026-06-09',
      });
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(nonRecurring);

      await expect(
        taskService.updateProperty(nonRecurring, 'scheduled', '2026-06-02')
      ).resolves.toBeDefined();
    });

    it('aborts the reschedule (no write, instances intact) when confirmClearInstances returns false for completion-anchored tasks', async () => {
      const recurringTask = TaskFactory.createTask({
        recurrence: 'FREQ=WEEKLY',
        recurrence_anchor: 'completion',
        scheduled: '2026-06-12',
        complete_instances: ['2026-06-08'],
        skipped_instances: ['2026-06-19'],
      });
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(recurringTask);
      const confirm = jest.fn(async () => false);

      const result = await taskService.updateProperty(recurringTask, 'scheduled', '2026-06-05', {
        confirmClearInstances: confirm,
      });

      expect(confirm).toHaveBeenCalledWith({ complete: ['2026-06-08'], skipped: ['2026-06-19'] });
      expect(result.complete_instances).toEqual(['2026-06-08']);
      expect(result.scheduled).toBe('2026-06-12'); // unchanged
      expect(mockPlugin.app.fileManager.processFrontMatter).not.toHaveBeenCalled();
    });

    it('proceeds and clears when confirmClearInstances returns true for completion-anchored tasks', async () => {
      const recurringTask = TaskFactory.createTask({
        recurrence: 'FREQ=WEEKLY',
        recurrence_anchor: 'completion',
        scheduled: '2026-06-12',
        complete_instances: ['2026-06-08'],
        skipped_instances: [],
      });
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(recurringTask);
      const confirm = jest.fn(async () => true);

      const result = await taskService.updateProperty(recurringTask, 'scheduled', '2026-06-05', {
        confirmClearInstances: confirm,
      });

      expect(confirm).toHaveBeenCalled();
      expect(result.complete_instances).toEqual([]);
    });

    it('aborts an unmarked scheduled-anchored landing-day clear when confirmClearInstances returns false', async () => {
      const recurringTask = TaskFactory.createTask({
        recurrence: 'FREQ=WEEKLY',
        scheduled: '2026-06-12',
        googleCalendarEventId: 'gcal-1',
        complete_instances: ['2026-06-05'],
        skipped_instances: ['2026-06-19'],
      });
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(recurringTask);
      const confirm = jest.fn(async () => false);

      const result = await taskService.updateProperty(recurringTask, 'scheduled', '2026-06-05', {
        confirmClearInstances: confirm,
      });

      expect(confirm).toHaveBeenCalledWith({ complete: ['2026-06-05'], skipped: [] });
      expect(result.complete_instances).toEqual(['2026-06-05']);
      expect(result.skipped_instances).toEqual(['2026-06-19']);
      expect(result.scheduled).toBe('2026-06-12');
      expect(mockPlugin.app.fileManager.processFrontMatter).not.toHaveBeenCalled();
    });

    it('does not call confirmClearInstances when nothing would be cleared', async () => {
      const recurringTask = TaskFactory.createTask({
        recurrence: 'FREQ=WEEKLY',
        scheduled: '2026-06-12',
        complete_instances: ['2026-05-01'],
        skipped_instances: [],
      });
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(recurringTask);
      const confirm = jest.fn(async () => true);

      await taskService.updateProperty(recurringTask, 'scheduled', '2026-06-05', {
        confirmClearInstances: confirm,
      });

      expect(confirm).not.toHaveBeenCalled();
    });

    it('should remove empty due/scheduled dates', async () => {
      await taskService.updateProperty(task, 'due', undefined);

      expect(mockPlugin.app.fileManager.processFrontMatter).toHaveBeenCalledWith(
        mockFile,
        expect.any(Function)
      );
    });

    it('should use fresh task data to prevent overwrites', async () => {
      const freshTask = { ...task, priority: 'medium' };
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(freshTask);

      const result = await taskService.updateProperty(task, 'status', 'done');

      expect(result.priority).toBe('medium'); // from fresh data
      expect(result.status).toBe('done'); // from update
    });

    it('should handle file not found error', async () => {
      mockPlugin.app.vault.getAbstractFileByPath.mockReturnValue(null);

      await expect(taskService.updateProperty(task, 'status', 'done'))
        .rejects.toThrow('Cannot find task file');
    });

    it('should handle cache errors gracefully', async () => {
      mockPlugin.cacheManager.updateTaskInfoInCache.mockImplementation(() => {
        throw new Error('Cache error');
      });

      // Should not throw, just log error
      const result = await taskService.updateProperty(task, 'priority', 'high');
      expect(result.priority).toBe('high');
    });

    it('should handle event emission errors gracefully', async () => {
      mockPlugin.emitter.trigger.mockImplementation(() => {
        throw new Error('Event error');
      });

      // Should not throw, just log error
      const result = await taskService.updateProperty(task, 'priority', 'high');
      expect(result.priority).toBe('high');
    });
  });

  describe('toggleArchive', () => {
    let task: TaskInfo;
    let mockFile: TFile;

    beforeEach(() => {
      task = TaskFactory.createTask({ archived: false, tags: ['task'] });
      mockFile = new TFile(task.path);
      mockPlugin.app.vault.getAbstractFileByPath.mockReturnValue(mockFile);
      mockPlugin.app.fileManager.renameFile = jest.fn().mockResolvedValue(undefined);
      mockPlugin.cacheManager.waitForFreshTaskData = jest.fn().mockResolvedValue(undefined);
      mockPlugin.taskCalendarSyncService = {
        isEnabled: jest.fn().mockReturnValue(false),
        deleteTaskFromCalendar: jest.fn().mockResolvedValue(true),
        updateTaskInCalendar: jest.fn().mockResolvedValue(undefined),
      };
    });

    it('should archive an unarchived task', async () => {
      const result = await taskService.toggleArchive(task);

      expect(result.archived).toBe(true);
      expect(result.tags).toContain('archived');
    });

    it('should unarchive an archived task', async () => {
      const archivedTask = TaskFactory.createTask({
        archived: true,
        tags: ['task', 'archived']
      });

      const result = await taskService.toggleArchive(archivedTask);

      expect(result.archived).toBe(false);
      expect(result.tags).not.toContain('archived');
    });

    it('should process task folder template variables when unarchiving a moved task', async () => {
      const archivedTask = TaskFactory.createTask({
        title: 'Repro task',
        path: '_PROJECTS/Demo/tasks/archive/repro.md',
        archived: true,
        tags: ['task', 'archived'],
        projects: ['[[_PROJECTS/Demo/Demo]]']
      });
      const archivedFile = new TFile(archivedTask.path);
      const restoredPath = '_PROJECTS/Demo/tasks/repro.md';
      const restoredFile = new TFile(restoredPath);
      let renamed = false;

      mockPlugin.settings.moveArchivedTasks = true;
      mockPlugin.settings.tasksFolder = '_PROJECTS/{{project}}/tasks';
      mockPlugin.app.metadataCache.getFirstLinkpathDest = jest.fn().mockImplementation((path: string) => {
        if (path === '_PROJECTS/Demo/Demo') {
          return { basename: 'Demo' };
        }
        return null;
      });
      mockPlugin.app.vault.getAbstractFileByPath.mockImplementation((path: string) => {
        if (path === archivedTask.path) {
          return archivedFile;
        }
        if (path === restoredPath && renamed) {
          return restoredFile;
        }
        return null;
      });
      mockPlugin.app.fileManager.renameFile.mockImplementation(async () => {
        renamed = true;
      });

      const result = await taskService.toggleArchive(archivedTask);

      expect(mockPlugin.app.fileManager.renameFile).toHaveBeenCalledWith(archivedFile, restoredPath);
      expect(result.path).toBe(restoredPath);
      expect(result.archived).toBe(false);
      expect(result.tags).not.toContain('archived');
    });

    it('should handle tasks without existing tags', async () => {
      const taskWithoutTags = TaskFactory.createTask({ tags: undefined });

      const result = await taskService.toggleArchive(taskWithoutTags);

      expect(result.tags).toEqual(['archived']);
    });

    it('should use custom archive tag from field mapping', async () => {
      // Update the fieldMapper to use a custom archive tag
      const customMapping = { 
        ...mockPlugin.fieldMapper.getMapping(),
        archiveTag: 'custom-archived'
      };
      mockPlugin.fieldMapper.updateMapping(customMapping);

      const result = await taskService.toggleArchive(task);

      expect(result.tags).toContain('custom-archived');
    });

    it('should preserve the Google Calendar event ID across an archive move and clear it after successful deletion', async () => {
      const taskWithCalendar = TaskFactory.createTask({
        path: 'TaskNotes/Tasks/archive-me.md',
        archived: false,
        tags: ['task'],
        googleCalendarEventId: 'master-event-id',
      });
      const originalFile = new TFile(taskWithCalendar.path);
      const archivedPath = 'TaskNotes/Archive/archive-me.md';
      const archivedFile = new TFile(archivedPath);
      let renamed = false;

      mockPlugin.settings.moveArchivedTasks = true;
      mockPlugin.settings.archiveFolder = 'TaskNotes/Archive';
      mockPlugin.app.vault.getAbstractFileByPath.mockImplementation((path: string) => {
        if (path === taskWithCalendar.path) {
          return originalFile;
        }
        if (path === archivedPath && renamed) {
          return archivedFile;
        }
        return null;
      });
      mockPlugin.app.fileManager.renameFile.mockImplementation(async () => {
        renamed = true;
      });
      mockPlugin.taskCalendarSyncService.isEnabled.mockReturnValue(true);

      const result = await taskService.toggleArchive(taskWithCalendar);

      expect(mockPlugin.taskCalendarSyncService.deleteTaskFromCalendar).toHaveBeenCalledWith(
        expect.objectContaining({
          path: archivedPath,
          googleCalendarEventId: 'master-event-id',
        })
      );
      expect(result.path).toBe(archivedPath);
      expect(result.archived).toBe(true);
      expect(result.googleCalendarEventId).toBeUndefined();
    });

    it('should keep the event ID when archive-time Google Calendar deletion fails', async () => {
      const taskWithCalendar = TaskFactory.createTask({
        archived: false,
        tags: ['task'],
        googleCalendarEventId: 'master-event-id',
      });

      mockPlugin.taskCalendarSyncService.isEnabled.mockReturnValue(true);
      mockPlugin.taskCalendarSyncService.deleteTaskFromCalendar.mockResolvedValue(false);

      const result = await taskService.toggleArchive(taskWithCalendar);

      expect(mockPlugin.taskCalendarSyncService.deleteTaskFromCalendar).toHaveBeenCalledTimes(1);
      expect(result.archived).toBe(true);
      expect(result.googleCalendarEventId).toBe('master-event-id');
    });
  });

  describe('startTimeTracking', () => {
    let task: TaskInfo;
    let mockFile: TFile;

    beforeEach(() => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2025-01-01T12:00:00Z'));

      task = TaskFactory.createTask();
      mockFile = new TFile(task.path);
      mockPlugin.app.vault.getAbstractFileByPath.mockReturnValue(mockFile);
      mockPlugin.getActiveTimeSession.mockReturnValue(null);
      mockPlugin.app.fileManager.processFrontMatter.mockImplementation(async (_file: any, fn: any) => {
        const frontmatter = { ...task, timeEntries: [...(task.timeEntries || [])] };
        fn(frontmatter);
      });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('should start time tracking for a task', async () => {
      const result = await taskService.startTimeTracking(task);

      expect(result.timeEntries).toHaveLength(1);
      expect(result.timeEntries![0]).toMatchObject({
        startTime: '2025-01-01T12:00:00.000Z',
        description: 'Work session'
      });
      expect(result.timeEntries![0].endTime).toBeUndefined();
    });

    it('should add to existing time entries', async () => {
      const taskWithEntries = TaskFactory.createTaskWithTimeTracking();
      task = taskWithEntries;
      const existingCount = taskWithEntries.timeEntries?.length || 0;

      const result = await taskService.startTimeTracking(taskWithEntries);

      expect(result.timeEntries).toHaveLength(existingCount + 1);
    });

    it('should prevent starting when already tracking', async () => {
      const activeSession = { startTime: '2025-01-01T11:00:00Z' };
      task.timeEntries = [activeSession];

      await expect(taskService.startTimeTracking(task))
        .rejects.toThrow('Time tracking is already active for this task');
    });

    it('should handle file not found error', async () => {
      mockPlugin.app.vault.getAbstractFileByPath.mockReturnValue(null);

      await expect(taskService.startTimeTracking(task))
        .rejects.toThrow('Cannot find task file');
    });
  });

  describe('stopTimeTracking', () => {
    let task: TaskInfo;
    let mockFile: TFile;
    let activeSession: TimeEntry;

    beforeEach(() => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2025-01-01T12:00:00Z'));

      activeSession = {
        startTime: '2025-01-01T11:00:00Z',
        description: 'Active session'
      };

      task = TaskFactory.createTask({
        timeEntries: [activeSession]
      });

      mockFile = new TFile(task.path);
      mockPlugin.app.vault.getAbstractFileByPath.mockReturnValue(mockFile);
      mockPlugin.getActiveTimeSession.mockReturnValue(activeSession);
      mockPlugin.app.fileManager.processFrontMatter.mockImplementation(async (_file: any, fn: any) => {
        const frontmatter = { ...task, timeEntries: [...(task.timeEntries || [])] };
        fn(frontmatter);
      });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('should stop active time tracking', async () => {
      const result = await taskService.stopTimeTracking(task);

      expect(result.timeEntries![0]).toMatchObject({
        startTime: '2025-01-01T11:00:00Z',
        endTime: '2025-01-01T12:00:00.000Z',
        description: 'Active session'
      });
    });

    it('should prevent stopping when not tracking', async () => {
      task.timeEntries = [];

      await expect(taskService.stopTimeTracking(task))
        .rejects.toThrow('No active time tracking session for this task');
    });

    it('should handle missing time entries array', async () => {
      const taskWithoutEntries = TaskFactory.createTask({ timeEntries: undefined });

      task = taskWithoutEntries;
      await expect(taskService.stopTimeTracking(taskWithoutEntries))
        .rejects.toThrow('No active time tracking session for this task');
    });
  });

  describe('updateTask', () => {
    let task: TaskInfo;
    let mockFile: TFile;

    beforeEach(() => {
      task = TaskFactory.createTask();
      mockFile = new TFile(task.path);
      mockPlugin.app.vault.getAbstractFileByPath.mockReturnValue(mockFile);
    });

    it('should update multiple properties', async () => {
      const updates = {
        title: 'Updated Task',
        priority: 'high',
        status: 'in-progress'
      };

      const result = await taskService.updateTask(task, updates);

      expect(result).toMatchObject(updates);
      expect(result.dateModified).toBe('2025-01-01T12:00:00Z');
    });

    it('should handle completion date for status changes', async () => {
      const updates = { status: 'done' };

      const result = await taskService.updateTask(task, updates);

      expect(result.status).toBe('done');
      expect(result.completedDate).toBe('2025-01-01');
    });

    it('should preserve complete_instances for recurring tasks', async () => {
      const recurringTask = TaskFactory.createRecurringTask('FREQ=DAILY', {
        complete_instances: ['2024-12-30', '2024-12-31']
      });

      mockPlugin.app.fileManager.processFrontMatter.mockImplementation(async (_file, fn) => fn({...recurringTask}));
      const result = await taskService.updateTask(recurringTask, { priority: 'high' });

      expect(result.complete_instances).toEqual(['2024-12-30', '2024-12-31']);
    });

    it('should remove undefined fields from frontmatter', async () => {
      const updates = {
        due: undefined,
        scheduled: undefined,
        timeEstimate: undefined
      };

      await taskService.updateTask(task, updates);

      // Verify that processFrontMatter callback removes these fields
      expect(mockPlugin.app.fileManager.processFrontMatter).toHaveBeenCalled();
    });

    it('should remove projects when set to an empty array', async () => {
      const taskWithProjects = TaskFactory.createTask({
        projects: ['[[Project Alpha]]']
      });
      mockFile = new TFile(taskWithProjects.path);
      mockPlugin.app.vault.getAbstractFileByPath.mockReturnValue(mockFile);

      let capturedFrontmatter: any = {};
      mockPlugin.app.fileManager.processFrontMatter.mockImplementation(async (_file, fn) => {
        capturedFrontmatter = { projects: ['[[Project Alpha]]'] };
        fn(capturedFrontmatter);
      });

      await taskService.updateTask(taskWithProjects, { projects: [] });

      expect(capturedFrontmatter.projects).toBeUndefined();
    });

    it('should preserve tags when not being updated', async () => {
      const taskWithTags = TaskFactory.createTask({ tags: ['task', 'important'] });
      const updates = { priority: 'high' };

      mockPlugin.app.fileManager.processFrontMatter.mockImplementation(async (_file, fn) => fn({...taskWithTags}));
      const result = await taskService.updateTask(taskWithTags, updates);

      expect(result.tags).toEqual(['task', 'important']);
    });

    it('should preserve tags as an array when updating a task identified by tags property (#1156)', async () => {
      mockPlugin.settings.taskIdentificationMethod = 'property';
      mockPlugin.settings.taskPropertyName = 'tags';
      mockPlugin.settings.taskPropertyValue = 'task';

      const taskWithTags = TaskFactory.createTask({ tags: ['task', 'important'] });
      let capturedFrontmatter: any = {};
      mockPlugin.app.fileManager.processFrontMatter.mockImplementation(async (_file, fn) => {
        capturedFrontmatter = { tags: ['task', 'important'] };
        fn(capturedFrontmatter);
      });

      const result = await taskService.updateTask(taskWithTags, { priority: 'high' });

      expect(capturedFrontmatter.tags).toEqual(['task', 'important']);
      expect(result.tags).toEqual(['task', 'important']);
    });

    it('should keep the identifier tag when editable tags are cleared in tags property mode (#1156)', async () => {
      mockPlugin.settings.taskIdentificationMethod = 'property';
      mockPlugin.settings.taskPropertyName = 'tags';
      mockPlugin.settings.taskPropertyValue = 'task';

      const taskWithTags = TaskFactory.createTask({ tags: ['task', 'important'] });
      let capturedFrontmatter: any = {};
      mockPlugin.app.fileManager.processFrontMatter.mockImplementation(async (_file, fn) => {
        capturedFrontmatter = { tags: ['task', 'important'] };
        fn(capturedFrontmatter);
      });

      const result = await taskService.updateTask(taskWithTags, { tags: [] });

      expect(capturedFrontmatter.tags).toEqual(['task']);
      expect(result.tags).toEqual(['task']);
    });

    it('should handle cache and event errors gracefully', async () => {
      mockPlugin.cacheManager.updateTaskInfoInCache.mockImplementation(() => {
        throw new Error('Cache error');
      });
      mockPlugin.emitter.trigger.mockImplementation(() => {
        throw new Error('Event error');
      });

      const updates = { priority: 'high' };
      const result = await taskService.updateTask(task, updates);

      expect(result.priority).toBe('high');
    });
  });

  describe('updateBlockingRelationships', () => {
    const blockedPath = 'Tasks/Blocked.md';
    let blocker: TaskInfo;
    let updateBlockedTask: jest.Mock;

    function blockedTaskWith(blockedBy: TaskInfo['blockedBy']): TaskInfo {
      const blocked = TaskFactory.createTask({ path: blockedPath, blockedBy });
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(blocked);
      return blocked;
    }

    beforeEach(() => {
      blocker = TaskFactory.createTask({ path: 'Tasks/Blocker.md' });
      updateBlockedTask = jest.fn().mockResolvedValue(undefined);
      mockPlugin.app.metadataCache.getFirstLinkpathDest = jest.fn(
        (linkpath: string) => new TFile(linkpath)
      );
    });

    it('rewrites the reltype and gap stored on a modified blocked task through the given update', async () => {
      const blocked = blockedTaskWith([
        { uid: 'Tasks/Blocker.md', reltype: 'FINISHTOSTART', gap: 'P1D' },
        { uid: 'Tasks/Other.md', reltype: 'STARTTOSTART' },
      ]);

      await taskService.updateBlockingRelationships(
        blocker,
        [],
        [],
        { [blockedPath]: { uid: '[[Blocked]]', reltype: 'STARTTOFINISH', gap: 'P3D' } },
        updateBlockedTask,
        [blockedPath]
      );

      expect(updateBlockedTask).toHaveBeenCalledTimes(1);
      expect(updateBlockedTask).toHaveBeenCalledWith(blocked, {
        blockedBy: [
          { uid: 'Tasks/Blocker.md', reltype: 'STARTTOFINISH', gap: 'P3D' },
          { uid: 'Tasks/Other.md', reltype: 'STARTTOSTART' },
        ],
      });
    });

    it('writes nothing for a modified path whose task does not list the relationship', async () => {
      blockedTaskWith([{ uid: 'Tasks/Other.md', reltype: 'FINISHTOSTART' }]);

      await taskService.updateBlockingRelationships(
        blocker,
        [],
        [],
        { [blockedPath]: { uid: '[[Blocked]]', reltype: 'STARTTOSTART' } },
        updateBlockedTask,
        [blockedPath]
      );

      expect(updateBlockedTask).not.toHaveBeenCalled();
    });
  });

  describe('repeatTask', () => {
    let completedTask: TaskInfo;
    let capturedFrontmatter: any;

    beforeEach(() => {
      completedTask = TaskFactory.createTask({
        status: 'done',
        completedDate: '2025-01-01',
        scheduled: '2024-12-28'
      });
      mockPlugin.app.vault.getAbstractFileByPath.mockReturnValue(new TFile(completedTask.path));
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(completedTask);

      mockPlugin.app.vault.process = jest.fn(async (_file: TFile, update: (content: string) => string) => update('latest content'));
      capturedFrontmatter = { completedDate: '2025-01-01', status: 'done' };
      mockPlugin.app.fileManager.processFrontMatter.mockImplementation(async (_file: any, fn: any) => {
        fn(capturedFrontmatter);
      });
    });

    it('should log the completion date and reopen the task', async () => {
      const result = await taskService.repeatTask(completedTask);

      expect(result.status).toBe('open');
      expect(result.complete_instances).toEqual(['2025-01-01']);
      expect(result.completedDate).toBeUndefined();
      expect(capturedFrontmatter.completedDate).toBeUndefined();
    });

    it('should append to an existing completion history', async () => {
      completedTask = TaskFactory.createTask({
        status: 'done',
        completedDate: '2025-01-01',
        complete_instances: ['2024-11-05']
      });
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(completedTask);

      const result = await taskService.repeatTask(completedTask);

      expect(result.complete_instances).toEqual(['2024-11-05', '2025-01-01']);
    });

    it('should not record the same completion date twice', async () => {
      completedTask = TaskFactory.createTask({
        status: 'done',
        completedDate: '2025-01-01',
        complete_instances: ['2025-01-01']
      });
      capturedFrontmatter.complete_instances = ['2025-01-01'];
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(completedTask);

      const result = await taskService.repeatTask(completedTask);

      expect(result.complete_instances).toEqual(['2025-01-01']);
      expect(result.status).toBe('open');
    });

    it('should store only the date part of a completion timestamp', async () => {
      completedTask = TaskFactory.createTask({
        status: 'done',
        completedDate: '2025-01-01T14:30:00'
      });
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(completedTask);

      const result = await taskService.repeatTask(completedTask);

      expect(result.complete_instances).toEqual(['2025-01-01']);
    });

    it('should still reopen a task that has no completion date', async () => {
      completedTask = TaskFactory.createTask({ status: 'done', completedDate: undefined });
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(completedTask);

      const result = await taskService.repeatTask(completedTask);

      expect(result.status).toBe('open');
      expect(result.complete_instances).toBeUndefined();
    });

    it('should reject a recurring task', async () => {
      const recurringTask = TaskFactory.createRecurringTask('FREQ=DAILY', { status: 'done' });
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(recurringTask);

      await expect(taskService.repeatTask(recurringTask)).rejects.toThrow('Task is recurring');
    });

    it('should reject a task that is not completed', async () => {
      const openTask = TaskFactory.createTask({ status: 'open' });
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(openTask);

      await expect(taskService.repeatTask(openTask)).rejects.toThrow('Task is not completed');
    });

    it('should unarchive before reopening an archived task', async () => {
      const archivedTask = TaskFactory.createTask({
        status: 'done',
        completedDate: '2025-01-01',
        archived: true
      });
      const unarchivedTask = { ...archivedTask, archived: false, path: 'tasks/unarchived.md' };
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(archivedTask);
      const toggleArchive = jest.spyOn(taskService, 'toggleArchive').mockResolvedValue(unarchivedTask);
      const updateTask = jest.spyOn(taskService, 'updateTask');

      const result = await taskService.repeatTask(archivedTask);

      expect(toggleArchive).toHaveBeenCalledWith(archivedTask);
      expect(updateTask).toHaveBeenCalledWith(unarchivedTask, expect.objectContaining({ status: 'open' }));
      expect(result.archived).toBe(false);
    });

    it('should reject materialized occurrences before writing', async () => {
      const occurrence = { ...completedTask, recurrence_parent: '[[Tasks/parent]]', occurrence_date: '2025-01-01' };
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(occurrence);
      await expect(taskService.repeatTask(occurrence)).rejects.toThrow('Task is recurring');
      expect(mockPlugin.app.fileManager.processFrontMatter).not.toHaveBeenCalled();
    });

    it('keeps a failed archive move best-effort and repeats at the original path', async () => {
      const archived = { ...completedTask, path: 'Archive/test.md', archived: true, tags: ['task', 'archived'] };
      const file = new TFile(archived.path);
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(archived);
      mockPlugin.settings.moveArchivedTasks = true;
      mockPlugin.settings.tasksFolder = 'Tasks';
      mockPlugin.app.vault.getAbstractFileByPath.mockImplementation((path: string) => path === archived.path ? file : null);
      mockPlugin.app.fileManager.renameFile = jest.fn().mockRejectedValue(new Error('move denied'));

      const result = await taskService.repeatTask(archived);

      expect(mockPlugin.app.fileManager.renameFile).toHaveBeenCalled();
      expect(result).toMatchObject({ path: archived.path, archived: false, status: 'open', complete_instances: ['2025-01-01'] });
      expect(capturedFrontmatter.status).toBe('open');
    });

    it('keeps unarchiving if reopening fails and does not reset checkboxes', async () => {
      const archived = { ...completedTask, archived: true, tags: ['task', 'archived'] };
      mockPlugin.cacheManager.getTaskInfo.mockResolvedValue(archived);
      mockPlugin.settings.resetCheckboxesOnRecurrence = true;
      mockPlugin.app.fileManager.processFrontMatter
        .mockImplementationOnce(async (_file: TFile, update: (fm: any) => void) => update(capturedFrontmatter))
        .mockRejectedValueOnce(new Error('reopen denied'));

      await expect(taskService.repeatTask(archived)).rejects.toThrow('reopen denied');
      expect(mockPlugin.cacheManager.updateTaskInfoInCache).toHaveBeenCalledWith(
        archived.path, expect.objectContaining({ archived: false, status: 'done' })
      );
      expect(mockPlugin.app.vault.process).not.toHaveBeenCalled();
    });

    it('keeps reopened status and history if the checkbox write fails', async () => {
      mockPlugin.settings.resetCheckboxesOnRecurrence = true;
      mockPlugin.app.vault.process.mockRejectedValueOnce(new Error('checkbox write denied'));

      await expect(taskService.repeatTask(completedTask)).rejects.toThrow('checkbox write denied');
      expect(capturedFrontmatter.status).toBe('open');
      expect(capturedFrontmatter.completedDate).toBeUndefined();
      expect(capturedFrontmatter.complete_instances).toEqual(['2025-01-01']);
    });

    it('should reset body checkboxes only when the recurrence setting is enabled', async () => {
      const helpers = jest.requireMock('../../../src/utils/helpers');
      helpers.splitFrontmatterAndBody.mockReturnValue({ frontmatter: 'title: Test', body: '- [x] Step one' });
      helpers.resetMarkdownCheckboxes.mockReturnValue({ content: '- [ ] Step one', changed: true });

      await taskService.repeatTask(completedTask);
      expect(mockPlugin.app.vault.modify).not.toHaveBeenCalled();

      mockPlugin.settings.resetCheckboxesOnRecurrence = true;
      const result = await taskService.repeatTask(completedTask);

      expect(mockPlugin.app.vault.process).toHaveBeenCalledTimes(1);
      expect(mockPlugin.app.vault.modify).not.toHaveBeenCalled();
      expect(await mockPlugin.app.vault.process.mock.results[0].value).toContain('- [ ] Step one');
      expect(result.details).toBe('- [ ] Step one');
    });
  });

  describe('deleteTask', () => {
    let task: TaskInfo;
    let mockFile: TFile;

    beforeEach(() => {
      task = TaskFactory.createTask();
      mockFile = new TFile(task.path);
      mockPlugin.app.vault.getAbstractFileByPath.mockReturnValue(mockFile);
    });

    it('should delete a task successfully', async () => {
      await taskService.deleteTask(task);

      expect(mockPlugin.app.fileManager.trashFile).toHaveBeenCalledWith(mockFile);
      expect(mockPlugin.cacheManager.clearCacheEntry).toHaveBeenCalledWith(task.path);
      expect(mockPlugin.emitter.trigger).toHaveBeenCalledWith('task-deleted', {
        path: task.path,
        deletedTask: task
      });
    });

    it('should handle file not found error', async () => {
      mockPlugin.app.vault.getAbstractFileByPath.mockReturnValue(null);

      await expect(taskService.deleteTask(task))
        .rejects.toThrow('Cannot find task file');
    });

    it('should handle vault deletion errors', async () => {
      mockPlugin.app.fileManager.trashFile.mockRejectedValue(new Error('Deletion failed'));

      await expect(taskService.deleteTask(task))
        .rejects.toThrow('Failed to delete task');
    });
  });

  describe('Error Handling', () => {
    it('should handle field mapper errors gracefully', async () => {
      // Create a spy on the real fieldMapper method to force it to throw
      const mapToFrontmatterSpy = jest.spyOn(mockPlugin.fieldMapper, 'mapToFrontmatter')
        .mockImplementation(() => {
          throw new Error('Field mapping error');
        });

      const taskData: TaskCreationData = { title: 'Error Test Task' };

      await expect(taskService.createTask(taskData))
        .rejects.toThrow('Failed to create task');

      mapToFrontmatterSpy.mockRestore();
    });

    it('should handle vault operation errors', async () => {
      mockPlugin.app.vault.create.mockRejectedValue(new Error('Vault error'));

      const taskData: TaskCreationData = { title: 'Vault Error Task' };

      await expect(taskService.createTask(taskData))
        .rejects.toThrow('Failed to create task');
    });

    it('should include error details in thrown errors', async () => {
      mockPlugin.app.vault.create.mockRejectedValue(new Error('Specific vault error'));

      const taskData: TaskCreationData = { title: 'Error Details Task' };

      await expect(taskService.createTask(taskData))
        .rejects.toThrow('Failed to create task: Specific vault error');
    });
  });

  describe('Integration Scenarios', () => {
    it('should handle complete task creation workflow', async () => {
      const taskData: TaskCreationData = {
        title: 'Integration Test Task',
        status: 'open',
        priority: 'normal',
        due: '2025-01-15',
        contexts: ['work'],
        timeEstimate: 60,
        details: 'Integration test details'
      };

      const { taskInfo } = await taskService.createTask(taskData);

      // Verify file creation
      expect(mockPlugin.app.vault.create).toHaveBeenCalledWith(
        expect.stringMatching(/integration-test-task\.md$/),
        expect.stringContaining('title: Integration Test Task')
      );

      // Verify cache update
      expect(mockPlugin.cacheManager.updateTaskInfoInCache).toHaveBeenCalledWith(
        taskInfo.path,
        taskInfo
      );

      // Verify event emission
      expect(mockPlugin.emitter.trigger).toHaveBeenCalledWith('task-updated', {
        path: taskInfo.path,
        updatedTask: taskInfo
      });

      // Verify task info structure
      expect(taskInfo).toMatchObject({
        title: 'Integration Test Task',
        status: 'open',
        priority: 'normal',
        due: '2025-01-15',
        contexts: ['work'],
        timeEstimate: 60,
        archived: false
      });
    });

    it('should handle task lifecycle from creation to completion', async () => {
      // Create task
      const { taskInfo: created } = await taskService.createTask({
        title: 'Lifecycle Task'
      });

      // Update task
      const updated = await taskService.updateTask(created, {
        status: 'in-progress',
        priority: 'high'
      });

      // Complete task
      const completed = await taskService.toggleStatus(updated);

      expect(completed.status).toBe('done');
      expect(completed.priority).toBe('high');
    });
  });
});
