// Plain-English errors ("what happened / what to try") and the sanitizing of
// diagnostic text. Pure functions: tested by scripts/test-errors.ts.

interface Known {
  test: RegExp
  what: string
  tryThis: string
}

const KNOWN: Known[] = [
  { test: /ENOSPC|No space left|disk is full|WinError 112|errno 28/i, what: 'The disk is full.', tryThis: 'Free some space (or choose an output folder on another disk), then resume.' },
  { test: /CUDA out of memory|OutOfMemoryError|CUBLAS_STATUS_ALLOC_FAILED|cudaErrorMemoryAllocation|out of memory on device/i, what: 'The graphics card ran out of memory.', tryThis: 'Close games, video editors or other programs using the graphics card, choose the "Background" resource profile, then resume.' },
  { test: /password|encrypted|PdfiumError.*\b(4|password)\b/i, what: 'This PDF is protected by a password.', tryThis: 'Open it in a PDF reader, save an unprotected copy, and convert the copy.' },
  { test: /Failed to load document|not a PDF|data format error|file is damaged|corrupt|PdfiumError|Invalid data found when processing input|moov atom not found/i, what: 'The file is damaged or not in the format its name says.', tryThis: 'Open it in another program to check it; if it opens, save or export a new copy and convert that.' },
  { test: /ConnectionError|ReadTimeout|IncompleteRead|ConnectTimeout|getaddrinfo|Temporary failure in name resolution|HTTPError|SSLError|ECONNRESET|ETIMEDOUT/i, what: 'A download was interrupted.', tryThis: 'Check the internet connection, then click Install (or resume) again: finished downloads are kept.' },
  { test: /PermissionError|Access is denied|EACCES|EPERM|read-only|WinError 5\b/i, what: 'Markmill was not allowed to write a file.', tryThis: 'Choose another output folder (not a protected or read-only one); if the folder is synced by OneDrive, wait for the sync to finish.' },
  { test: /WinError 206|path too long|ENAMETOOLONG|filename or extension is too long/i, what: 'A file path is too long for Windows.', tryThis: 'Choose a shorter output folder (for example C:\\Notes) or shorten the file name.' },
  { test: /stopped unexpectedly|stopped without a message|exit code/i, what: 'The conversion engine stopped unexpectedly.', tryThis: 'Resume the job: it continues from its last checkpoint. If it happens again, copy the diagnostic information into a bug report.' }
]

export function explain(message: string): string {
  const k = KNOWN.find((x) => x.test.test(message))
  return k ? `${k.what} ${k.tryThis}` : message
}

// Diagnostic text must carry no personal path and no file name.
export function sanitize(text: string, home?: string): string {
  let out = text
  // Windows paths (drive or UNC), with or without quotes, up to a quote or end of token run.
  out = out.replace(/(?:[A-Za-z]:\\|\\\\)[^"'\n\r<>|]*/g, '<path>')
  out = out.replace(/\/(?:Users|home)\/[^\s"']+/g, '<path>')
  if (home) out = out.split(home).join('<home>') // anything left, e.g. in a relative form
  // Bare file names with a document or media extension.
  out = out.replace(/[^\s"'/\\<>|]+\.(pdf|mp3|m4a|wav|flac|ogg|opus|aac|wma|mp4|mkv|mov|webm|avi|md|srt|vtt|epub|docx?)\b/gi, '<file>')
  return out
}
