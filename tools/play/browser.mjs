/** A browser without a window for the tools, by BROWSER=chromium, firefox or webkit. Where there is no graphics card a program draws; Firefox wants a screen for that: xvfb-run -a node ... */
import { chromium, firefox, webkit } from '@playwright/test';

export const kind = process.env.BROWSER ?? 'chromium';
export const launch = () => ({
  chromium: () => chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] }),
  firefox: () => firefox.launch({ firefoxUserPrefs: { 'webgl.force-enabled': true, 'webgl.forbid-software': false } }),
  webkit: () => webkit.launch(),
})[kind]();
