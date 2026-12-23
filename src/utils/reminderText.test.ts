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

  it("adds the business's country code to a number written the local way", () => {
    const to = (phone: string, place?: string) => whatsAppLink(phone, "", place)?.replace(/^.*me\/|\?.*$/g, "");
    expect(to("3300 0000", "BH")).toBe("97333000000");
    expect(to("050 123 4567", "ae")).toBe("971501234567");
    expect(to("0501234567", "SAR")).toBe("966501234567");
    expect(to("٣٣٠٠٠٠٠٠", "BH")).toBe("97333000000");
    // Already whole, or a country it does not know: as it is written.
    expect(to("+966 50 123 4567", "BH")).toBe("966501234567");
    expect(to("00971501234567", "BH")).toBe("971501234567");
    expect(to("97333000000", "BH")).toBe("97333000000");
    expect(to("33000000")).toBe("33000000");
  });

  it("is nothing without a number", () => {
    expect(whatsAppLink("n/a", "Hi")).toBeNull();
    expect(whatsAppLink(null, "Hi")).toBeNull();
  });
});
