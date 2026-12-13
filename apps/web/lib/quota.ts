/** A per-organization resource quota was reached. */
export class QuotaExceededError extends Error {}

export const MAX_APPLICATIONS_PER_ORGANIZATION = 25;
export const MAX_DATABASES_PER_ORGANIZATION = 5;
export const MAX_ACCESS_KEYS_PER_ORGANIZATION = 20;
