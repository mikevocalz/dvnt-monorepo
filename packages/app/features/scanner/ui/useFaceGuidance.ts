type Lighting = "ok" | "low" | "high";

type Guidance = {
  hint: string;
  lighting: Lighting;
  lightingMessage?: string;
  hasFace: boolean;
};

// Simplified version without face detection - provides static guidance
// Face detection can be re-enabled once package compatibility is resolved
const STATIC_GUIDANCE: Guidance = {
  hint: "Position your face inside the frame",
  lighting: "ok",
  lightingMessage: "Good lighting",
  hasFace: true,
};

export function useFaceGuidance() {
  // Return undefined frameProcessor - camera will work without face detection
  return { guidance: STATIC_GUIDANCE, frameProcessor: undefined };
}
