import { operation, service } from 'nexus-rpc';

export const echoService = service('toolkit-echo', {
  echo: operation<string, string>(),
  delayed: operation<string, string>(),
  hold: operation<string, string>(),
  retry: operation<string, string>(),
  fail: operation<string, string>(),
});
