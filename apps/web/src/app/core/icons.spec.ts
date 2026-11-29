import { SecurityContext } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatIconRegistry } from '@angular/material/icon';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';
import { ICONS, registerIcons } from './icons';

describe('registerIcons (U8a)', () => {
  it('registers every icon as a same-origin file', () => {
    const addSvgIcon = vi.spyOn(TestBed.inject(MatIconRegistry), 'addSvgIcon');
    const sanitizer = TestBed.inject(DomSanitizer);
    TestBed.runInInjectionContext(registerIcons);

    expect(addSvgIcon).toHaveBeenCalledTimes(ICONS.length);
    for (const [name, url] of addSvgIcon.mock.calls) {
      expect(sanitizer.sanitize(SecurityContext.RESOURCE_URL, url as SafeResourceUrl)).toBe(
        `icons/${name}.svg`,
      );
    }
  });
});
