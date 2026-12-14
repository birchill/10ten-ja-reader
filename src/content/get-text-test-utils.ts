// We can't get glyph metrics for characters in text inputs (<input> or
// <textarea>) so we just set various CSS properties to try to ensure characters
// have a known width and spacing from which we can estimate positions.
export function makeMonospace(elem: HTMLElement, advance: number) {
  elem.style.padding = '0px';
  elem.style.fontSize = `${advance}px`;
  elem.style.fontFamily = 'Noto Sans JP';
  elem.style.fontKerning = 'none';
  elem.style.fontVariantLigatures = 'none';
  elem.style.letterSpacing = `calc(${advance}px - 1ic)`;
}
