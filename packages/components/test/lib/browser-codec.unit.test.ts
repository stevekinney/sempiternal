import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  codecFindings,
  findCodecAccess,
} from '../../../../tooling/check-ui-codec.ts';

// The Payloads page decodes through the host: it sends `payload.decode` and the host decides
// whether a codec is configured and who may use it. Nothing the kit ships to a browser holds a codec
// endpoint or a credential.
describe('browser code and the codec', () => {
  it('holds no codec endpoint or credential anywhere in the kit', () => {
    expect(codecFindings([join(import.meta.dirname, '../../src')])).toEqual([]);
  });

  it('recognises a browser that builds a codec of its own', () => {
    expect(
      findCodecAccess(
        "const codec = createHttpCodec({ endpoint, provenance: { mode: 'browser-http' } });",
      ),
    ).toEqual(['HTTP codec builder', 'browser-side decoder mode']);
  });

  it('leaves the page that decodes through the host alone', () => {
    expect(
      findCodecAccess(
        "import { payloadOperations } from 'sempiternal-web/codecs'; await transport().execute(payloadOperations.decode, locator);",
      ),
    ).toEqual([]);
  });
});
