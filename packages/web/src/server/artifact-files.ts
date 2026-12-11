import { constants } from 'node:fs';
import { lstat, open, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FileHandle } from 'node:fs/promises';

export function absent(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

export async function privateDirectory(path: string) {
  const info = await lstat(path);
  if (
    !info.isDirectory() ||
    (info.mode & 0o077) !== 0 ||
    (process.getuid && info.uid !== process.getuid())
  )
    throw new Error(
      'Artifact storage requires a private, host-owned directory.',
    );
}

export async function privateFile(
  path: string,
  access: number,
  maximum: number,
) {
  const file = await open(
    path,
    access | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const info = await file.stat();
    if (
      !info.isFile() ||
      info.nlink !== 1 ||
      (info.mode & 0o077) !== 0 ||
      info.size > maximum ||
      (process.getuid && info.uid !== process.getuid())
    )
      throw new Error(
        'Artifact storage requires a regular, private file within its size limit.',
      );
    return { file, size: info.size };
  } catch (error) {
    await file.close();
    throw error;
  }
}

export async function readBytes(
  file: FileHandle,
  length: number,
  position: number,
) {
  const buffer = Buffer.alloc(length);
  let offset = 0;
  while (offset < length) {
    const { bytesRead } = await file.read(
      buffer,
      offset,
      length - offset,
      position + offset,
    );
    if (bytesRead === 0) throw new Error('Artifact data ended unexpectedly.');
    offset += bytesRead;
  }
  return buffer;
}

export async function replaceManifest(
  folder: string,
  value: unknown,
  signal: AbortSignal,
) {
  const temporary = join(folder, 'manifest.next');
  await rm(temporary, { force: true });
  try {
    await writeFile(temporary, JSON.stringify(value), {
      mode: 0o600,
      flag: 'wx',
    });
    signal.throwIfAborted();
    await rename(temporary, join(folder, 'manifest.json'));
  } finally {
    await rm(temporary, { force: true });
  }
}
