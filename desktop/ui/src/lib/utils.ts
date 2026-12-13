// routing-override: skipped — user approved direct redesign build in current session
// plan-exempt — plans/261109-desktop-ui-raycast-redesign
import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
