// In-app icon from docs/design/icon.html. Colors come from theme tokens
// (--icon-*), so it switches with the theme.
const SVG = `<svg viewBox="0 0 32 32" role="img" aria-label="Danshari">
  <rect x="0.25" y="0.25" width="31.5" height="31.5" rx="7"
        fill="var(--icon-bg)" stroke="var(--icon-hairline)" stroke-width="0.5"/>
  <g fill="var(--icon-fg)">
    <path d="M6 29 H26 L24 24 H8 Z"/>
    <rect x="10" y="20" width="12" height="4"/>
    <path d="M6 20 H26 L22.5 16 H9.5 Z"/>
    <rect x="12" y="13" width="8" height="3"/>
    <path d="M9 13 H16 V10 H12 Z"/>
    <path d="M16.5 8.5 H23 L20.5 5.5 H16.5 Z"/>
    <rect x="3" y="12" width="3" height="3"/>
    <rect x="25.75" y="12" width="3.5" height="3"/>
    <path d="M4 9 H7.5 L6.75 7.5 H4.75 Z"/>
    <path d="M28 9 H24.5 L25.25 7.5 H27.25 Z"/>
  </g>
  <rect x="14" y="2" width="4" height="2" fill="var(--icon-cap)"/>
  <g stroke="var(--icon-fg)" stroke-width="0.8" stroke-linecap="round" opacity="0.5">
    <path d="M0.9 13.5 H2"/><path d="M30.1 13.5 H31.1"/>
    <path d="M3.4 6.6 L2.5 5.7"/><path d="M28.6 6.6 L29.5 5.7"/>
  </g>
</svg>`;

export function appIcon(size: number): SVGSVGElement {
  const tpl = document.createElement('template');
  tpl.innerHTML = SVG;
  const svg = tpl.content.firstElementChild as SVGSVGElement;
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.classList.add('app-icon');
  return svg;
}
