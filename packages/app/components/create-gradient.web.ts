// Shared by the Create button and the audio Lynk host ring. The caller owns
// the surface, glow, and reduced-motion treatment.
export const createGradientFlowKeyframes =
  "@keyframes dvntCreateFlow { 0%{background-position:0% 50%} 50%{background-position:100% 50%} 100%{background-position:0% 50%} }";

export const createGradientFlowStyles = `
  background-image: linear-gradient(120deg,#3FDCFF 0%,#FF5BFC 33%,#8A40CF 66%,#3FDCFF 100%);
  background-size: 300% 300%;`;

export const createGradientFlowAnimation = "dvntCreateFlow 4s ease infinite";
