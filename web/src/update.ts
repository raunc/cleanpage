// Offline support and updates through the service worker. A new version is
// not applied by itself: a bar offers to reload, so a conversion in progress
// is never interrupted.
import { registerSW } from 'virtual:pwa-register';

const bar = document.getElementById('update')!;
const reload = document.getElementById('update-reload') as HTMLButtonElement;

const update = registerSW({
  onNeedRefresh: () => {
    bar.hidden = false;
  },
});

reload.addEventListener('click', () => {
  reload.disabled = true;
  void update(true);
});
