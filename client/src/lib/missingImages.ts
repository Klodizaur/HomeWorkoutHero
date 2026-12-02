/**
 * The app's own pictures (video thumbnails, plan covers, profile pictures)
 * live as files in its data folder. If one can't be loaded — the server
 * couldn't rebuild it, or it's offline — the image is hidden instead of
 * showing the browser's broken-image icon, and whatever sits behind it (the
 * card's own tile colour) shows through. Installed once, for every <img>.
 */
const OWN = /\/(thumbnails|plan-backgrounds|profile-pictures)\//;

export function installMissingImageFallback(): void {
  window.addEventListener('error', event => {
    const img = event.target;
    if (img instanceof HTMLImageElement && OWN.test(img.currentSrc || img.src)) img.classList.add('img-missing');
  }, true);
  // A picture that loads later (rebuilt, back online) shows again.
  window.addEventListener('load', event => {
    const img = event.target;
    if (img instanceof HTMLImageElement) img.classList.remove('img-missing');
  }, true);
}
