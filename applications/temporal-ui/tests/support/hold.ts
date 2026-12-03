// A promise a spec resolves by hand, so a stubbed read can stay in flight while the page is looked
// at and then be released. There is no sleep and no timeout to tune: the page waits for the
// release, and the spec decides when it comes.

export type Hold = { released: Promise<void>; release: () => void };

export function hold(): Hold {
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { released, release };
}
