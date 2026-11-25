/**
 * Whether a plan review is open beside the page. The review is a drawer on the viewport's right
 * edge, so the application shell reads this to leave it room and to fold the page rail into its
 * menu while the review takes the width. `PlanReview` sets it and clears it when it closes.
 */
export const reviewPanel = $state({ open: false });
