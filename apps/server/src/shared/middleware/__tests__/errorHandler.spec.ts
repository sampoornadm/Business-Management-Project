import { describe, expect, it } from "vitest";

import { uniqueViolationTarget } from "../errorHandler.middleware.js";

describe("uniqueViolationTarget", () => {
  it("reads Prisma engine meta.target", () => {
    expect(uniqueViolationTarget({ target: ["email"] })).toBe("email");
  });

  it("recovers the columns from a pg driver-adapter constraint name", () => {
    const meta = (index: string, table: string) => ({
      driverAdapterError: { cause: { kind: "UniqueConstraintViolation", table, constraint: { index } } },
    });
    expect(uniqueViolationTarget(meta("users_email_key", "users"))).toBe("email");
    expect(uniqueViolationTarget(meta("tender_items_tenderId_code_key", "tender_items"))).toBe("tenderId, code");
  });

  it("prefers adapter-reported fields and falls back to 'field'", () => {
    expect(uniqueViolationTarget({ driverAdapterError: { cause: { constraint: { fields: ["a", "b"] } } } })).toBe("a, b");
    expect(uniqueViolationTarget(undefined)).toBe("field");
  });
});
