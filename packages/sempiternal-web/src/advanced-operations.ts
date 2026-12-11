import { z } from 'zod';
import { defineOperation } from './operation.js';
import { systemInformationSchema } from './administration-information.js';
import { searchAttributeTypesSchema } from './visibility.js';
import { wireRecordSchema } from './wire.js';

const connectionReference = (
  _input: Record<string, never>,
  context: { connectionId: string },
) => ({
  kind: 'connection' as const,
  connectionId: context.connectionId,
});

export const advancedSystemInfoOperation = defineOperation({
  id: 'advanced.system-info',
  family: 'advanced',
  behavior: 'read',
  input: z.strictObject({}),
  output: systemInformationSchema,
  reference: connectionReference,
});

export const advancedSearchAttributesOperation = defineOperation({
  id: 'advanced.search-attributes',
  family: 'advanced',
  behavior: 'read',
  input: z.strictObject({}),
  output: z.strictObject({
    searchAttributes: searchAttributeTypesSchema,
    observation: wireRecordSchema,
  }),
  reference: connectionReference,
});

/** The intentionally small, read-only advanced RPC surface. */
export const advancedOperations = {
  systemInfo: advancedSystemInfoOperation,
  searchAttributes: advancedSearchAttributesOperation,
} as const;
