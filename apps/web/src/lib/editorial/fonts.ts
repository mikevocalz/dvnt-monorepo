import { readFile } from "node:fs/promises";
import path from "node:path";

export interface SatoriFontConfig {
  name: string;
  data: Buffer;
  weight: number;
  style: "normal";
}

const FONT_FILES = [
  { file: "Inter-Regular.ttf", name: "Inter", weight: 400 },
  { file: "Inter-SemiBold.ttf", name: "Inter", weight: 600 },
  { file: "Inter-Bold.ttf", name: "Inter", weight: 700 },
  { file: "SpaceGrotesk-Regular.ttf", name: "SpaceGrotesk", weight: 400 },
  { file: "SpaceGrotesk-Bold.ttf", name: "SpaceGrotesk", weight: 700 },
  { file: "BraveGates.ttf", name: "BraveGates", weight: 400 },
  { file: "Republica-Minor.ttf", name: "RepublicaMinor", weight: 400 },
  { file: "redhat.ttf", name: "RedHat", weight: 400 },
  { file: "oasis.ttf", name: "Oasis", weight: 400 },
  { file: "LightBrighter.ttf", name: "LightBrighter", weight: 400 },
] as const;

let cached: Promise<SatoriFontConfig[]> | undefined;

export function defaultFontDirectory(): string {
  return path.join(process.cwd(), "public", "fonts");
}

export async function loadEditorialFonts(fontDirectory: string = defaultFontDirectory()): Promise<SatoriFontConfig[]> {
  const fonts: SatoriFontConfig[] = [];
  for (const entry of FONT_FILES) {
    const data = await readFile(path.join(fontDirectory, entry.file));
    fonts.push({ name: entry.name, data, weight: entry.weight, style: "normal" });
  }
  return fonts;
}

export function loadEditorialFontsCached(fontDirectory?: string): Promise<SatoriFontConfig[]> {
  if (!cached) cached = loadEditorialFonts(fontDirectory);
  return cached;
}
