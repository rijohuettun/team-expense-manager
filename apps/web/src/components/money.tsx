import { formatPaise } from "@tem/shared";
import { cx } from "./ui";

/** ₹ amount with tabular digits. `signed` shows + for credits and − for debits. */
export function Money({ paise, type, className }: { paise: number; type?: "debit" | "credit"; className?: string }) {
  const sign = type === "credit" ? "+ " : type === "debit" ? "− " : paise < 0 ? "− " : "";
  return (
    <span className={cx("num whitespace-nowrap", type === "credit" && "text-credit", className)}>
      {sign}₹ {formatPaise(Math.abs(paise))}
    </span>
  );
}
