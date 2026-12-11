import assert from 'node:assert/strict';
import test from 'node:test';
import { copyPromptSafely } from './shotClipboard';

function withClipboardEnvironment(
  clipboardWrite: (() => Promise<void>) | undefined,
  execCommand: () => boolean,
  run: () => Promise<void>
): Promise<void> {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const appended: Array<{ value: string; remove: () => void }> = [];
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: clipboardWrite
      ? { clipboard: { writeText: clipboardWrite } }
      : {},
  });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      body: { appendChild: (node: { value: string; remove: () => void }) => appended.push(node) },
      createElement: () => ({
        value: '',
        style: {},
        setAttribute() {},
        select() {},
        remove() { this.removed = true; },
      }),
      execCommand,
    },
  });
  return run().finally(() => {
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
    else delete (globalThis as { navigator?: Navigator }).navigator;
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete (globalThis as { document?: Document }).document;
  });
}

test('clipboard API success reports a successful copy without invoking fallback', async () => {
  let fallbackCalls = 0;
  await withClipboardEnvironment(
    async () => undefined,
    () => { fallbackCalls += 1; return false; },
    async () => {
      assert.equal(await copyPromptSafely('prompt text'), true);
      assert.equal(fallbackCalls, 0);
    }
  );
});

test('rejected clipboard API succeeds only when execCommand fallback succeeds', async () => {
  await withClipboardEnvironment(
    async () => { throw new Error('clipboard denied'); },
    () => true,
    async () => assert.equal(await copyPromptSafely('prompt text'), true)
  );
});

test('copy failure is reported when both clipboard paths fail', async () => {
  await withClipboardEnvironment(
    async () => { throw new Error('clipboard denied'); },
    () => false,
    async () => assert.equal(await copyPromptSafely('prompt text'), false)
  );
});
