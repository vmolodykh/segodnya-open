import { format, isValid, parse } from "date-fns";
import { ru } from "date-fns/locale";

export function formatLocalDate(key: string, pattern = "d MMMM"): string {
  const date = parse(key, "yyyy-MM-dd", new Date(2000, 0, 1));
  return isValid(date) ? format(date, pattern, { locale: ru }) : key;
}
