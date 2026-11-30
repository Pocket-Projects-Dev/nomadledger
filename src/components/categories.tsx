"use client";
import { BedDouble, Car, Receipt, ShoppingBag, Ticket, Utensils, type LucideIcon } from "lucide-react";

export const CATEGORIES: Array<{ id: string; label: string; Icon: LucideIcon }> = [
  { id: "food", label: "Food", Icon: Utensils },
  { id: "stay", label: "Stay", Icon: BedDouble },
  { id: "travel", label: "Travel", Icon: Car },
  { id: "activities", label: "Activities", Icon: Ticket },
  { id: "shopping", label: "Shopping", Icon: ShoppingBag },
  { id: "other", label: "Other", Icon: Receipt },
];

export function categoryOf(id: string) {
  return CATEGORIES.find((c) => c.id === id) ?? CATEGORIES[CATEGORIES.length - 1];
}
