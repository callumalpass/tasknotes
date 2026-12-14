import { expect, test } from '@playwright/test';
import { closeObsidian, launchObsidian, setObsidianViewport } from '../obsidian';

test('the mobile Create example stays outside editable text and still works when typed', async () => {
  const instance = await launchObsidian();
  const { page } = instance;
  const folder = `Issue2848-${Date.now()}`;
  const example = 'Buy groceries tomorrow at 3pm @home #errands';

  try {
    await setObsidianViewport(page, { width: 390, height: 800 });
    // Desktop Obsidian with the mobile layout.
    await page.evaluate(folder => {
      document.body.classList.add('is-mobile');
      const app = (window as any).app;
      const plugin = app.plugins.plugins.tasknotes;
      plugin.settings.enableNaturalLanguageInput = true;
      plugin.settings.nlpDefaultToScheduled = false;
      plugin.settings.storeTitleInFilename = false;
      plugin.settings.tasksFolder = folder;
      app.commands.executeCommandById('tasknotes:create-new-task');
    }, folder);
    const modal = page.locator('.modal.mod-tasknotes');
    const input = modal.locator('.tn-task-modal__markdown-editor--nlp .cm-content');
    const placeholder = modal.getByText(example, { exact: true });
    await expect(placeholder).toBeVisible();
    await expect(input).toHaveAttribute('aria-placeholder', example);
    await input.click();

    // Model a WebView edit that leaves the placeholder's text behind as ordinary
    // content after its widget wrapper is removed. Let CodeMirror reconcile the DOM.
    await input.evaluate(editor => {
      const widget = editor.querySelector('.cm-placeholder');
      if (widget) widget.replaceWith(...widget.childNodes);
    });
    const savedTask = () => page.evaluate(folder => {
      const app = (window as any).app;
      const file = app.vault.getMarkdownFiles().find((candidate: any) => candidate.parent?.path === folder);
      return file ? app.metadataCache.getFileCache(file)?.frontmatter : null;
    }, folder);
    const create = modal.getByRole('button', { name: 'Create task', exact: true });
    await create.click();
    await expect(modal.getByText('Please enter a task title')).toBeVisible();
    expect(await savedTask()).toBeNull();

    // Enter the exact same words as real input. NLP must still parse and save them.
    await input.click();
    await page.keyboard.insertText(example);
    await expect(input.locator('.tn-nlp-highlight--due')).toHaveText('tomorrow at 3pm');
    await expect(modal.locator('.tn-task-modal__nlp-placeholder')).toBeHidden();
    await input.press('Control+a');
    await input.press('Backspace');
    await expect(placeholder).toBeVisible();
    await expect(input.locator('.tn-nlp-highlight')).toHaveCount(0);
    await page.keyboard.insertText(example);
    await create.click();
    await expect(modal).toHaveCount(0);
    await expect.poll(savedTask).toMatchObject({
      title: 'Buy groceries',
      due: expect.stringMatching(/T15:00/),
      tags: expect.arrayContaining(['errands']),
    });
  } finally {
    try {
      await page.evaluate(async folder => {
        const vault = (window as any).app.vault;
        const fixture = vault.getAbstractFileByPath(folder);
        if (fixture) await vault.delete(fixture, true);
      }, folder);
    } finally {
      await closeObsidian(instance);
    }
  }
});
