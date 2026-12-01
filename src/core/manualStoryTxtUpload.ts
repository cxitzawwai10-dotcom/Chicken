export interface TxtValidationResult {
  valid: boolean;
  content?: string;
  charCount?: number;
  error?: string;
}

export interface PendingTxtUpload {
  filename: string;
  content: string;
  charCount: number;
}

export type TxtUploadResolution = 'insert_directly' | 'ask_user_choice';
export type TxtUploadChoice = 'append' | 'replace' | 'cancel';

export const MAX_MANUAL_TXT_BYTES = 5 * 1024 * 1024; // 5 MB

export function validateManualTxtFile(params: {
  filename: string;
  mimeType?: string;
  sizeBytes?: number;
  rawText: string;
}): TxtValidationResult {
  const { filename, mimeType = '', sizeBytes, rawText } = params;
  const trimmedName = filename.trim();
  const hasTxtExtension = /\.txt$/i.test(trimmedName);
  const isPlainTextMime =
    mimeType === '' || mimeType === 'text/plain' || mimeType.startsWith('text/plain;');

  if (!hasTxtExtension && !isPlainTextMime) {
    return {
      valid: false,
      error: `Unsupported file type for "${trimmedName || 'file'}". Please upload a plain-text .txt file.`,
    };
  }

  if (typeof sizeBytes === 'number' && sizeBytes > MAX_MANUAL_TXT_BYTES) {
    return {
      valid: false,
      error: `File "${trimmedName}" exceeds the 5 MB limit. Please upload a smaller .txt file.`,
    };
  }

  if (rawText.includes('\u0000')) {
    return {
      valid: false,
      error: `File "${trimmedName}" appears to contain binary data instead of UTF-8 plain text.`,
    };
  }

  const normalized = rawText
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim();

  if (!normalized) {
    return {
      valid: false,
      error: `File "${trimmedName || 'selected file'}" is empty. Please choose a .txt file with story text.`,
    };
  }

  return {
    valid: true,
    content: normalized,
    charCount: normalized.length,
  };
}

export function resolveTxtUploadAction(existingDescription: string): TxtUploadResolution {
  return existingDescription.trim().length > 0 ? 'ask_user_choice' : 'insert_directly';
}

export function applyTxtUploadChoice(
  existingDescription: string,
  uploadedText: string,
  choice: TxtUploadChoice
): string {
  if (choice === 'cancel') return existingDescription;
  if (choice === 'replace') return uploadedText;

  // Append while preserving existing text cleanly
  const trimmedExisting = existingDescription.replace(/\s+$/, '');
  const trimmedUpload = uploadedText.replace(/^\s+/, '');
  if (!trimmedExisting) return trimmedUpload;
  if (!trimmedUpload) return existingDescription;
  return `${trimmedExisting}\n\n${trimmedUpload}`;
}
