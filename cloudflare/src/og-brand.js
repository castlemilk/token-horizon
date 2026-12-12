// Shared by the static preview builder and the request-time SVG renderers.
export const colors = { black: '#000000', panel: '#0D0D0D', text: '#FAFAFA', muted: '#B1B1B1', line: '#303030' };
export const markPath = 'M2 11a10.05 10.05 0 0 1 20 0H2Zm0 2h20A10.05 10.05 0 0 1 2 13Z';

export function mark(x, y, size, fill = colors.text) {
  return `<g transform="translate(${x} ${y}) scale(${size / 24})"><path d="${markPath}" fill="${fill}"/></g>`;
}
