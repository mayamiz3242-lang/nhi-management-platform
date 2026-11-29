import { inject } from '@angular/core';
import { MatIconRegistry } from '@angular/material/icon';
import { DomSanitizer } from '@angular/platform-browser';

// Every icon the app uses, served from public/icons on our own origin (decision U8a).
export const ICONS = [
  'shield_person',
  'link_off',
  'refresh',
  'inbox',
  'sync_problem',
  'error',
  'check_circle',
  'arrow_downward',
  'arrow_upward',
  'content_copy',
  'warning',
  'key',
] as const;

export type IconName = (typeof ICONS)[number];

/** Registers the SVG icons for `<mat-icon svgIcon="…">`; runs once at startup. */
export function registerIcons(): void {
  const registry = inject(MatIconRegistry);
  const sanitizer = inject(DomSanitizer);
  for (const name of ICONS) {
    registry.addSvgIcon(name, sanitizer.bypassSecurityTrustResourceUrl(`icons/${name}.svg`));
  }
}
