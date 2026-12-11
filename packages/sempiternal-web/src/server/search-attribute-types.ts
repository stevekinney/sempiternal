import proto from '@temporalio/proto';
import { z } from 'zod';
import { searchAttributeTypesSchema } from '../visibility.js';

const native = proto.temporal.api.enums.v1.IndexedValueType;
export const searchAttributeTypeCodes = {
  text: native.INDEXED_VALUE_TYPE_TEXT,
  keyword: native.INDEXED_VALUE_TYPE_KEYWORD,
  integer: native.INDEXED_VALUE_TYPE_INT,
  double: native.INDEXED_VALUE_TYPE_DOUBLE,
  boolean: native.INDEXED_VALUE_TYPE_BOOL,
  datetime: native.INDEXED_VALUE_TYPE_DATETIME,
  'keyword-list': native.INDEXED_VALUE_TYPE_KEYWORD_LIST,
} as const;

const names = new Map<number, string>(
  Object.entries(searchAttributeTypeCodes).map(([name, code]) => [code, name]),
);

const codes = z.record(z.string(), z.number().int()).default({});

export function inspectSearchAttributeTypes(value: unknown) {
  return searchAttributeTypesSchema.parse(
    Object.fromEntries(
      Object.entries(codes.parse(value)).map(([name, code]) => [
        name,
        names.get(code) ?? 'unknown',
      ]),
    ),
  );
}
