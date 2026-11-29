/** What a saved file was called and how large it was, in the words the page says it with. */
export type SavedFile = { name: string; size: string };

const sizeWords = (bytes: number) =>
  bytes < 1024 ? `${bytes} B` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/**
 * Hands the viewer a JSON file: the browser's own save, from a temporary link. The text is made
 * here from what the gateway answered, so the file holds exactly what the page was given.
 */
export function saveJson(name: string, value: unknown): SavedFile {
  const text = JSON.stringify(value, null, 2);
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return { name, size: sizeWords(blob.size) };
}
