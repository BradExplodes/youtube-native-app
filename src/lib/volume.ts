// The volume slider's curve, shared by the player bar and the phone remote.
// YouTube's volume gets loud fast, so the slider is stretched at the quiet end: its
// first half covers 0-20%, its second half 20-100%. YouTube takes whole numbers only.
const KNEE_SLIDER = 50;
export const KNEE_VOLUME = 20;
export const toVolume = (slider: number) =>
  slider <= KNEE_SLIDER
    ? (slider * KNEE_VOLUME) / KNEE_SLIDER
    : KNEE_VOLUME + ((slider - KNEE_SLIDER) * (100 - KNEE_VOLUME)) / (100 - KNEE_SLIDER);
export const toSlider = (volume: number) =>
  volume <= KNEE_VOLUME
    ? (volume * KNEE_SLIDER) / KNEE_VOLUME
    : KNEE_SLIDER + ((volume - KNEE_VOLUME) * (100 - KNEE_SLIDER)) / (100 - KNEE_VOLUME);
