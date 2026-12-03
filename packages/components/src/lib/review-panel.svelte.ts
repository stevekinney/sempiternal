/**
 * Whether a plan review is open beside the page. The review is a drawer on the viewport's right
 * edge, so the application shell reads this to leave it room and to fold the page rail into its
 * menu while the review takes the width. `PlanReview` holds it while it is open and lets go when
 * it closes.
 */
export const reviewPanel = $state({ open: false });

let holders = 0;

/**
 * Marks a review as open beside the page and returns the function that lets go. It counts its
 * holders, because switching from one row's review to another's mounts the new review before the
 * old one lets go, and the page must stay made room for throughout.
 */
export function holdReviewPanel(): () => void {
  holders += 1;
  reviewPanel.open = true;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holders -= 1;
    reviewPanel.open = holders > 0;
  };
}
