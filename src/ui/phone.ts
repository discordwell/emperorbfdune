/** A battle on a phone fills the screen. A browser gives all of it only for a touch, so it is asked with the first one; who leaves it again is not asked twice. */
export function fillScreen(): void {
  window.addEventListener('touchend', () => {
    if (!document.fullscreenElement) void document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
  }, { once: true });
}
