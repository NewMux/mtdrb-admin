// Which MTDRB Go plan an App Store product id is, for the owner console's money
// figures (platform_billing_events.plan and billing_period). Product ids today:
// mtdrb_gym_month, mtdrb_gym_annual, mtdrb_go_pro_month, mtdrb_go_pro_annual,
// mtdrb_tracking_month, mtdrb_tracking_annual (and the sandbox-only
// mtdrb_tracking_lifetime). A gym's id is checked first,
// because a gym product could also say "pro".

export type BillingPlan = { plan: "gym" | "trainer_pro" | "tracking" | null; billing_period: "month" | "year" };

/** A yearly product (apple-subscription-sync stores its price as a twelfth a month). */
export function isAnnualProduct(productId: string): boolean {
  return /annual|year|yearly|12m|1y/i.test(productId);
}

export function planForProduct(productId: string | null | undefined): BillingPlan {
  const id = typeof productId === "string" ? productId.trim() : "";
  const plan = /gym/i.test(id) ? "gym" : /track/i.test(id) ? "tracking" : /pro/i.test(id) ? "trainer_pro" : null;
  return { plan, billing_period: isAnnualProduct(id) ? "year" : "month" };
}
