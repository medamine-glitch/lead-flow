import { onlineManager } from '@tanstack/react-query';
import { WifiOff } from 'lucide-react';
import { useSyncExternalStore } from 'react';

/** Shown while the device has no internet: the pages show the data saved on the phone. */
export function OfflineBanner() {
  const online = useSyncExternalStore(
    (cb) => onlineManager.subscribe(cb),
    () => onlineManager.isOnline(),
  );
  if (online) return null;
  return (
    <div className="sticky top-0 z-40 flex items-center justify-center gap-2 bg-amber-500 px-3 py-1.5 text-center text-xs font-medium text-white">
      <WifiOff className="size-3.5 shrink-0" />
      Hors ligne : vous voyez les dernières données enregistrées. Les modifications ne sont pas possibles avant le retour d'internet.
    </div>
  );
}
