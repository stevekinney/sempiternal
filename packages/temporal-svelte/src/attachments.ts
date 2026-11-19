import { untrack } from 'svelte';
import type { Attachment } from 'svelte/attachments';

/** Lease a resource for the lifetime of the attached element. */
export function activateResource(resource: {
  activate(): () => void;
}): Attachment {
  return () => untrack(() => resource.activate());
}

/** Request one page on intersection and disconnect the observer on teardown. */
export function loadMoreWhenVisible(
  resource: { loadMore(): Promise<void> },
  options?: IntersectionObserverInit,
): Attachment {
  return (element) => {
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting))
        void resource.loadMore().catch(() => undefined);
    }, options);
    observer.observe(element);
    return () => observer.disconnect();
  };
}
