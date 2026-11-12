/** Wires optional integrations into the core services. Imported by the Pages app AND the cron Worker. */
import { sendCapi } from './services/capi';
import { setPurchaseHook } from './services/deals';
import { setCapiHook } from './services/whatsapp';

setCapiHook(async (ctx, lead) => {
  await sendCapi(ctx, lead, 'Contact');
});
setPurchaseHook(async (ctx, lead, deal) => {
  await sendCapi(ctx, lead, 'Purchase', deal);
});

export {};
