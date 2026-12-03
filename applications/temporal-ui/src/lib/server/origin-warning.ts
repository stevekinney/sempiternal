// Commands and every gateway read are checked against the request's public origin. adapter-node
// derives that origin as `https://<host>` unless `ORIGIN` (or both `PROTOCOL_HEADER` and
// `HOST_HEADER`) is set, so a bare `node build/index.js` over plain HTTP answers every gateway call
// with FORBIDDEN "Cross-origin operation denied." This names the cause at startup.

export type OriginEnvironment = Record<string, string | undefined>;

/** A startup warning when the public origin is not configured, or `undefined` when it is. */
export function originConfigurationWarning(
  environment: OriginEnvironment,
): string | undefined {
  const hasOrigin = (environment.ORIGIN ?? '') !== '';
  const hasHeaders =
    (environment.PROTOCOL_HEADER ?? '') !== '' &&
    (environment.HOST_HEADER ?? '') !== '';
  if (hasOrigin || hasHeaders) return undefined;
  return (
    'ORIGIN is not set. The Temporal UI treats requests as https://<host>, so a browser that ' +
    'opened it over http (for example http://127.0.0.1:3000) gets FORBIDDEN "Cross-origin ' +
    'operation denied." from every gateway call. Set ORIGIN to the address the browser uses, ' +
    'such as ORIGIN=http://127.0.0.1:3000.'
  );
}
