const offset = Number(process.env.SEMPITERNAL_TEST_PORT_OFFSET ?? 0);

if (!Number.isSafeInteger(offset) || offset < 0 || offset > 48_300) {
  throw new Error(
    'SEMPITERNAL_TEST_PORT_OFFSET must be an integer between 0 and 48300.',
  );
}

export function browserTestPort(defaultPort: number): number {
  return defaultPort + offset;
}

export const plainSveltePreviewPort = browserTestPort(4173);
export const kitPreviewPort = browserTestPort(4174);
export const plainSveltePreviewUrl = `http://127.0.0.1:${plainSveltePreviewPort}`;
export const kitPreviewUrl = `http://127.0.0.1:${kitPreviewPort}`;
