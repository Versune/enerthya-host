import { describe, expect, it } from "vitest";
import { isCronDue, isValidCron, nextCronOccurrence } from "../src/cron";

const utc = (text: string) => new Date(`${text}Z`);

describe("cron expressions", () => {
  it("accepts the usual shapes and refuses broken ones", () => {
    expect(isValidCron("*/5 * * * *")).toBe(true);
    expect(isValidCron("0 3 * * 1-5")).toBe(true);
    expect(isValidCron("15,45 2 1,15 * 0")).toBe(true);
    expect(isValidCron("* * * *")).toBe(false);
    expect(isValidCron("60 * * * *")).toBe(false);
    expect(isValidCron("* * 0 * *")).toBe(false);
    expect(isValidCron("* * * 13 *")).toBe(false);
    expect(isValidCron("*/0 * * * *")).toBe(false);
    expect(isValidCron("1-2-3 * * * *")).toBe(false);
  });

  it("finds the next matching minute in UTC", () => {
    expect(nextCronOccurrence("*/5 * * * *", utc("2026-12-17T00:01:30"))?.toISOString()).toBe(
      "2026-12-17T00:05:00.000Z",
    );
    expect(nextCronOccurrence("30 4 * * *", utc("2026-12-17T00:00:00"))?.toISOString()).toBe(
      "2026-12-17T04:30:00.000Z",
    );
  });

  it("rolls over days, months and leap years", () => {
    expect(nextCronOccurrence("0 0 1 * *", utc("2026-12-17T10:00:00"))?.toISOString()).toBe(
      "2027-01-01T00:00:00.000Z",
    );
    expect(nextCronOccurrence("0 0 29 2 *", utc("2026-03-01T00:00:00"))?.toISOString()).toBe(
      "2028-02-29T00:00:00.000Z",
    );
  });

  it("treats Sunday as 0 or 7 and matches either day field when both are restricted", () => {
    expect(nextCronOccurrence("0 0 * * 7", utc("2026-12-18T00:00:00"))?.getUTCDay()).toBe(0);
    // Day 13 or a Friday, whichever comes first.
    const next = nextCronOccurrence("0 0 13 * 5", utc("2026-12-18T00:00:00"));
    expect(next?.toISOString()).toBe("2026-12-25T00:00:00.000Z");
  });

  it("marks a schedule due once its slot after the last enqueue has passed", () => {
    const created = utc("2026-12-17T00:00:00");
    expect(isCronDue("*/5 * * * *", null, created, utc("2026-12-17T00:04:59"))).toBe(false);
    expect(isCronDue("*/5 * * * *", null, created, utc("2026-12-17T00:05:00"))).toBe(true);
    expect(
      isCronDue("*/5 * * * *", utc("2026-12-17T00:05:00"), created, utc("2026-12-17T00:09:00")),
    ).toBe(false);
  });
});
