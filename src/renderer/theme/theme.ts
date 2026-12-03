import type { DanshariApi } from '../../shared/types';

/** Theme is decided in main (nativeTheme); mirror it on <html data-theme>. */
export function initTheme(api: DanshariApi): void {
  const apply = (dark: boolean) => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  };
  apply(api.theme.isDark());
  api.theme.onChange(apply);
}
