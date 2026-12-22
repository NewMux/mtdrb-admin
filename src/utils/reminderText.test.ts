import { describe, expect, it } from "vitest";
import { daysPhrase, longDay } from "./reminderText";
import { whatsAppLink } from "./whatsappLink";

describe("reminder words", () => {
  it("count days in both languages, as the database does", () => {
    expect([1, 5].map((n) => daysPhrase(n, "en"))).toEqual(["1 day", "5 days"]);
    expect([1, 2, 7, 14, 100].map((n) => daysPhrase(n, "ar"))).toEqual(["يوم واحد", "يومين", "7 أيام", "14 يومًا", "100 يوم"]);
  });

  it("write a date in both languages", () => {
    const day = new Date(2027, 0, 5);
    expect([longDay(day, "en"), longDay(day, "ar")]).toEqual(["5 January 2027", "5 يناير 2027"]);
  });
});

describe("whatsAppLink", () => {
  it("takes a number however it is written", () => {
    expect(whatsAppLink("+973 3600-0000", "Hi & bye")).toBe("https://wa.me/97336000000?text=Hi%20%26%20bye");
    expect(whatsAppLink("0097336000000", "")).toBe("https://wa.me/97336000000?text=");
  });

  it("is nothing without a number", () => {
    expect(whatsAppLink("n/a", "Hi")).toBeNull();
    expect(whatsAppLink(null, "Hi")).toBeNull();
  });
});
