/**
 * Renders a non-destructive TikTok / YouTube Shorts safe-zone guide overlay
 * over the 9:16 live preview canvas (never baked into exported MP4s).
 */
export function createSafeZoneOverlay(): HTMLElement {
  const overlay = document.createElement('div');
  overlay.className = 'safe-zone-overlay';
  overlay.setAttribute('aria-hidden', 'true');
  overlay.innerHTML = `
    <div class="sz-top">Top UI / Following Bar</div>
    <div class="sz-middle">
      <div class="sz-right-rail">
        <div class="sz-icon-dot"></div>
        <div class="sz-icon-dot"></div>
        <div class="sz-icon-dot"></div>
        <div class="sz-icon-dot"></div>
      </div>
    </div>
    <div class="sz-bottom">
      <span>Caption / Music Safe Zone</span>
      <div class="sz-caption-bar"></div>
      <div class="sz-caption-bar short"></div>
    </div>
  `;
  return overlay;
}
