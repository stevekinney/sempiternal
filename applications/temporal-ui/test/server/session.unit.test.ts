import { expect, test, vi } from 'vitest';
import {
  ensureSession,
  sessionCookieName,
  setSession,
} from '../../src/lib/server/session.js';

const cookies = () => ({ get: vi.fn(() => undefined), set: vi.fn() });

test('the session cookie is secure when the page is served over HTTPS', () => {
  const jar = cookies();
  ensureSession(jar, new URL('https://temporal.example/'));
  expect(jar.set).toHaveBeenCalledWith(
    sessionCookieName,
    expect.any(String),
    expect.objectContaining({
      secure: true,
      httpOnly: true,
      sameSite: 'strict',
    }),
  );
});

test('over plain HTTP on the loopback the session cookie is not secure, so the browser keeps it', () => {
  const jar = cookies();
  setSession(jar, 'key', new URL('http://127.0.0.1:8233/'));
  expect(jar.set).toHaveBeenCalledWith(
    sessionCookieName,
    'key',
    expect.objectContaining({ secure: false }),
  );
});
