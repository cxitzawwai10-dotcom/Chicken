import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_MANUAL_TXT_BYTES,
  applyTxtUploadChoice,
  resolveTxtUploadAction,
  validateManualTxtFile,
} from './manualStoryTxtUpload';

test('validateManualTxtFile rejects non-txt, oversized, binary, and empty files', () => {
  const wrongExt = validateManualTxtFile({
    filename: 'story.pdf',
    mimeType: 'application/pdf',
    rawText: 'Some story text',
  });
  assert.equal(wrongExt.valid, false);
  assert.match(wrongExt.error || '', /\.txt/i);

  const tooBig = validateManualTxtFile({
    filename: 'huge.txt',
    mimeType: 'text/plain',
    sizeBytes: MAX_MANUAL_TXT_BYTES + 1,
    rawText: 'abc',
  });
  assert.equal(tooBig.valid, false);
  assert.match(tooBig.error || '', /5 MB/);

  const binary = validateManualTxtFile({
    filename: 'binary.txt',
    mimeType: 'text/plain',
    rawText: 'abc\u0000def',
  });
  assert.equal(binary.valid, false);

  const empty = validateManualTxtFile({
    filename: 'empty.txt',
    mimeType: 'text/plain',
    rawText: '   \n\r\n  ',
  });
  assert.equal(empty.valid, false);
});

test('validateManualTxtFile normalizes BOM and CRLF while preserving Burmese text', () => {
  const res = validateManualTxtFile({
    filename: 'burmese-story.txt',
    mimeType: 'text/plain',
    sizeBytes: 120,
    rawText: '\uFEFFမိုးနှောင်းရွာသော ရန်ကုန်ည\r\nအခန်း (၁)\r\nဇာတ်လမ်းအစ။  ',
  });
  assert.equal(res.valid, true);
  assert.equal(res.content, 'မိုးနှောင်းရွာသော ရန်ကုန်ည\nအခန်း (၁)\nဇာတ်လမ်းအစ။');
  assert.equal(res.charCount, res.content?.length);
});

test('resolveTxtUploadAction inserts directly when empty and asks choice when existing text exists', () => {
  assert.equal(resolveTxtUploadAction(''), 'insert_directly');
  assert.equal(resolveTxtUploadAction('   \n  '), 'insert_directly');
  assert.equal(resolveTxtUploadAction('Existing Burmese story'), 'ask_user_choice');
});

test('applyTxtUploadChoice supports replace, append, and cancel without losing existing text', () => {
  const existing = 'Existing chapter premise.';
  const uploaded = 'Uploaded second paragraph.';

  assert.equal(applyTxtUploadChoice(existing, uploaded, 'cancel'), existing);
  assert.equal(applyTxtUploadChoice(existing, uploaded, 'replace'), uploaded);
  assert.equal(
    applyTxtUploadChoice(existing, uploaded, 'append'),
    'Existing chapter premise.\n\nUploaded second paragraph.'
  );
});
