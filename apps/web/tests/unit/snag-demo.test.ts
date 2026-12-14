import { describe, expect, it } from "vitest";
import {
  SNAG_DEMO_EXAMPLES,
  SNAG_DEMO_FALLBACK_MESSAGE,
  SNAG_DEMO_MAX_CHARS,
  analyzeSnagText,
} from "@/lib/snag-demo";

describe("analyzeSnagText deterministic parser", () => {
  it("parses all 4 landing example chips with relative dates anchored to Tue 1 Dec", () => {
    const cases = [
      {
        input: SNAG_DEMO_EXAMPLES[0], // "I'll send the deck by Friday"
        dueDayIndex: 4,
        dueLabel: "Friday 17:00",
        effortMinutes: 120,
        effortLabel: "2 hours",
        snagSentence: "Nothing is scheduled before Friday 17:00",
      },
      {
        input: SNAG_DEMO_EXAMPLES[1], // "Rent is due on the 5th"
        dueDayIndex: 5,
        dueLabel: "Saturday 5 Dec, 17:00",
        effortMinutes: 30,
        effortLabel: "30 min",
        snagSentence: "Nothing is scheduled before Saturday 5 Dec, 17:00",
      },
      {
        input: SNAG_DEMO_EXAMPLES[2], // "Let's catch up next week"
        dueDayIndex: 7,
        dueLabel: "Monday 7 Dec",
        effortMinutes: 45,
        effortLabel: "45 min",
        snagSentence: "Nothing is scheduled before Monday 7 Dec",
      },
      {
        input: SNAG_DEMO_EXAMPLES[3], // "Call mom on Sunday"
        dueDayIndex: 6,
        dueLabel: "Sunday 18:00",
        effortMinutes: 30,
        effortLabel: "30 min",
        snagSentence: "Nothing is scheduled before Sunday 18:00",
      },
    ];

    for (const tc of cases) {
      const res = analyzeSnagText(tc.input);
      expect(res.found).toBe(true);
      expect(res.dueDayIndex).toBe(tc.dueDayIndex);
      expect(res.dueLabel).toBe(tc.dueLabel);
      expect(res.effortMinutes).toBe(tc.effortMinutes);
      expect(res.effortLabel).toBe(tc.effortLabel);
      expect(res.snagSentence).toBe(tc.snagSentence);
      expect(res.suggestedSlot).not.toBeNull();
    }
  });

  it("resolves today, tomorrow, mid-week weekdays, and ordinal dates relative to Tue 1 Dec", () => {
    expect(analyzeSnagText("I will review the PR today").dueLabel).toBe("Tuesday 17:00");
    expect(analyzeSnagText("I'll submit the form tomorrow").dueLabel).toBe("Wednesday 17:00");
    expect(analyzeSnagText("Need to book travel by Thursday").dueLabel).toBe("Thursday 17:00");
    expect(analyzeSnagText("I'll send notes on Monday").dueLabel).toBe("Monday 7 Dec");
    expect(analyzeSnagText("Invoice is due on the 3rd").dueLabel).toBe("Thursday 3 Dec, 17:00");
  });

  it("clamps inputs longer than 140 characters and strips control characters cleanly", () => {
    const longInput = `I'll send the deck by Friday ${"extra ".repeat(30)}`;
    const res = analyzeSnagText(`  I'll\u0000\u0007 send\n the deck\t by Friday  `);
    expect(res.found).toBe(true);
    expect(res.sanitizedInput).toBe("I'll send the deck by Friday");

    const clamped = analyzeSnagText(longInput);
    expect(clamped.sanitizedInput.length).toBeLessThanOrEqual(SNAG_DEMO_MAX_CHARS);
    expect(clamped.found).toBe(true);
  });

  it("returns neutral fallback on empty, plain non-promise, hostile markup, and non-English text", () => {
    const rejectedInputs = [
      "",
      "   ",
      "Hello there, nice weather today",
      "<img src=x onerror=alert(1)>",
      "<script>I'll send the deck by Friday</script>",
      "javascript:alert(1) send deck",
      "कल तक काम पूरा करना है",
      "Je vais envoyer le dossier vendredi",
      "来週までに資料を送ります",
    ];

    for (const raw of rejectedInputs) {
      const res = analyzeSnagText(raw);
      expect(res.found, `Expected rejected for "${raw}"`).toBe(false);
      expect(res.snagSentence).toBe(SNAG_DEMO_FALLBACK_MESSAGE);
      expect(res.suggestedSlot).toBeNull();
    }
  });
});
