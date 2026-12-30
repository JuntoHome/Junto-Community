import { Inter } from "next/font/google";
import { cn } from "@/lib/cn";

// Variable font: one file covers every weight. Listing static weights makes the Turbopack font
// loader fail (see src/app/layout.tsx).
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

/**
 * The classes for the element around the Translator: its design system (`.translator-theme` in
 * globals.css: palette, corners, shadows) and the Inter font it uses.
 */
export const translatorTheme = cn("translator-theme", inter.variable);
