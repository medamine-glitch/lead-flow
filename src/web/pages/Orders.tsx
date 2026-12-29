import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calculator, Check, Pencil, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/misc';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CalculatorDialog } from '@/components/orders/Calculator';
import { OrderDialog, type Order } from '@/components/orders/OrderDialog';
import { useBoot } from '@/hooks/useBoot';
import { useOpenLead } from '@/hooks/useLeads';
import { api, ApiError } from '@/lib/api';
import { dateOnly, money } from '@/lib/format';

const STATUS: Record<string, { label: string; variant: 'warning' | 'default' | 'secondary' }> = {
  pending: { label: 'À valider', variant: 'warning' },
  approved: { label: 'Validée', variant: 'default' },
  rejected: { label: 'Refusée', variant: 'secondary' },
};

export default function Orders() {
  const boot = useBoot();
  const qc = useQueryClient();
  const openLead = useOpenLead();
  const [edit, setEdit] = useState<Order | null>(null);
  const [calc, setCalc] = useState(false);
  const { data, isLoading } = useQuery({ queryKey: ['orders'], queryFn: () => api<{ orders: Order[] }>('/orders') });
  const act = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'approve' | 'reject' }) => api(`/orders/${id}/${action}`, { method: 'POST', body: {} }),
    onSuccess: (_d, v) => {
      toast.success(v.action === 'approve' ? 'Validée et ajoutée à la feuille des commandes' : 'Commande refusée');
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['goals'] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Échec'),
  });
  const orders = data?.orders ?? [];
  const tab = (s: string) => orders.filter((o) => o.status === s);

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Commandes</h1>
        <Button variant="outline" className="ms-auto" onClick={() => setCalc(true)}>
          <Calculator /> Calculateur
        </Button>
      </header>
      <p className="text-sm text-muted-foreground">Pour créer une commande, ouvrez la fiche du client et cliquez sur « Nouvelle commande ».</p>
      {isLoading ? (
        <Skeleton className="h-48" />
      ) : (
        <Tabs defaultValue="pending">
          <TabsList>
            <TabsTrigger value="pending">À valider ({tab('pending').length})</TabsTrigger>
            <TabsTrigger value="approved">Validées ({tab('approved').length})</TabsTrigger>
            <TabsTrigger value="rejected">Refusées ({tab('rejected').length})</TabsTrigger>
          </TabsList>
          {(['pending', 'approved', 'rejected'] as const).map((s) => (
            <TabsContent key={s} value={s}>
              {tab(s).length === 0 ? (
                <Card className="p-4 text-sm text-muted-foreground">Aucune commande.</Card>
              ) : (
                <div className="flex flex-col gap-2">
                  {tab(s).map((o) => {
                    const colors = Object.entries((o.colors ?? {}) as Record<string, number>).filter(([, n]) => n > 0);
                    const profit = o.prix_final + (o.pose ? o.pose_price : 0) + o.avance - o.mafloor - (o.pose ? o.pose_cost : 0) - o.tva;
                    return (
                      <Card key={o.id} className="flex flex-col gap-2 p-3 text-sm sm:flex-row sm:items-center">
                        <button type="button" className="flex-1 text-start" onClick={() => openLead(o.lead_code)}>
                          <p className="font-medium">
                            {o.full_name} <Badge variant={STATUS[o.status]?.variant ?? 'secondary'} className="ms-1">{STATUS[o.status]?.label ?? o.status}</Badge>
                            <span className="ms-2 text-xs font-normal text-muted-foreground">{o.order_status} · {dateOnly(o.date)}{o.created_by_name ? ` · par ${o.created_by_name}` : ''}</span>
                          </p>
                          <p className="tabular text-muted-foreground">
                            {o.tiles} dalles{colors.length ? ` (${colors.map(([c, n]) => `${c.toLowerCase()} ${n}`).join(', ')})` : ''}
                            {o.plinthes ? ` · ${o.plinthes} plinthes` : ''}{o.angles ? ` · ${o.angles} angles` : ''}{o.pose ? ` · pose ${money(o.pose_price)}` : ''}
                          </p>
                          <p className="tabular">
                            Prix final {money(o.prix_final)}{o.avance ? ` + avance ${money(o.avance)}` : ''} · Mafloor {money(o.mafloor)}
                            {boot.isAdmin && <> · <span className={profit < 0 ? 'text-destructive' : 'text-emerald-600'}>profit {money(profit)}</span></>}
                          </p>
                          {o.review_note && <p className="text-xs text-muted-foreground">Note: {o.review_note}</p>}
                        </button>
                        {o.status === 'pending' && (
                          <div className="flex gap-2">
                            <Button size="sm" variant="ghost" onClick={() => setEdit(o)}><Pencil /> Modifier</Button>
                            {boot.isAdmin && (
                              <>
                                <Button size="sm" variant="outline" disabled={act.isPending} onClick={() => confirm('Refuser cette commande ?') && act.mutate({ id: o.id, action: 'reject' })}>
                                  <X /> Refuser
                                </Button>
                                <Button size="sm" disabled={act.isPending} onClick={() => confirm('Valider et ajouter cette commande à la feuille des commandes ?') && act.mutate({ id: o.id, action: 'approve' })}>
                                  <Check /> Valider
                                </Button>
                              </>
                            )}
                          </div>
                        )}
                      </Card>
                    );
                  })}
                </div>
              )}
            </TabsContent>
          ))}
        </Tabs>
      )}
      {edit && <OrderDialog order={edit} onClose={() => setEdit(null)} />}
      <CalculatorDialog open={calc} onClose={() => setCalc(false)} quoteLead={null} />
    </div>
  );
}
