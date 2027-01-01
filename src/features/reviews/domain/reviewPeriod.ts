import type { LocalDateKey } from "../../../core/domain/entity";

export type ReviewPeriodType = "daily" | "weekly" | "monthly";
export type ReviewPeriod = { type: ReviewPeriodType; key: string; from: LocalDateKey; through: LocalDateKey };

function addDays(date: LocalDateKey, amount: number): LocalDateKey {
  const [year, month, day] = date.split("-").map(Number);
  const result = new Date(year, month - 1, day + amount, 12);
  return `${result.getFullYear()}-${String(result.getMonth() + 1).padStart(2, "0")}-${String(result.getDate()).padStart(2, "0")}` as LocalDateKey;
}

export function reviewPeriod(type: ReviewPeriodType, today: LocalDateKey): ReviewPeriod {
  if (type === "daily") return { type, key: today, from: today, through: today };
  if (type === "weekly") {
    const weekday = new Date(`${today}T12:00:00`).getDay();
    const from = addDays(today, -((weekday + 6) % 7));
    return { type, key: from, from, through: addDays(from, 6) };
  }
  const [year, month] = today.split("-");
  const from = `${year}-${month}-01` as LocalDateKey;
  const through = `${year}-${month}-${String(new Date(Number(year), Number(month), 0).getDate()).padStart(2, "0")}` as LocalDateKey;
  return { type, key: `${year}-${month}`, from, through };
}

export function dateIsInReviewPeriod(date: string, period: ReviewPeriod): boolean {
  return date >= period.from && date <= period.through;
}
