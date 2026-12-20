import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BarChart3, ChevronRight, KeyRound, Plus, UserCheck, UserX } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Label, Select } from '@/components/ui/input';
import { Avatar, Skeleton } from '@/components/ui/misc';
import { useBoot } from '@/hooks/useBoot';
import { api, ApiError } from '@/lib/api';
import { dateOnly } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

interface Member {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'agent';
  active: boolean;
  phone: string;
  created_at: string;
}

export default function Team() {
  const { t } = useI18n();
  const boot = useBoot();
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [resetFor, setResetFor] = useState<Member | null>(null);
  const { data, isLoading } = useQuery({ queryKey: ['team'], queryFn: () => api<{ users: Member[] }>('/team') });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) => api(`/team/${id}`, { method: 'PATCH', body }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['team'] });
      qc.invalidateQueries({ queryKey: ['me'] });
      toast.success(t('common.saved'));
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Failed'),
  });

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <header className="flex items-center">
        <h1 className="text-2xl font-semibold tracking-tight">{t('nav.team')}</h1>
        <Button className="ms-auto" onClick={() => setAdding(true)}>
          <Plus /> {t('common.add')}
        </Button>
      </header>
      <p className="text-sm text-muted-foreground">New leads are distributed round-robin between active agents (Settings › General). Deactivating a user signs them out everywhere. Click a person to see their calls and statistics.</p>
      {isLoading && <Skeleton className="h-40" />}
      <Card className="divide-y">
        {data?.users.map((u) => (
          <div key={u.id} className="flex flex-wrap items-center gap-3 p-4">
            <Link to={`/team/${u.id}`} className="group flex min-w-0 flex-1 items-center gap-3 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" title="See this person's calls and statistics">
              <Avatar name={u.name} />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 font-medium group-hover:text-primary">
                  {u.name} {!u.active && <Badge variant="secondary">inactive</Badge>}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {u.email} · since {dateOnly(u.created_at)}
                </p>
              </div>
              <span className="hidden items-center gap-1 text-xs text-muted-foreground group-hover:text-primary sm:inline-flex">
                <BarChart3 className="size-3.5" /> Stats
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
            </Link>
            <Select value={u.role} className="w-28" onChange={(e) => patch.mutate({ id: u.id, body: { role: e.target.value } })} aria-label="Role" disabled={u.id === boot.user.id}>
              <option value="agent">agent</option>
              <option value="admin">admin</option>
            </Select>
            <Button variant="ghost" size="icon" onClick={() => setResetFor(u)} aria-label="Reset password" title="Reset password">
              <KeyRound />
            </Button>
            {u.id !== boot.user.id && (
              <Button variant="ghost" size="icon" onClick={() => patch.mutate({ id: u.id, body: { active: !u.active } })} aria-label={u.active ? 'Deactivate' : 'Activate'} title={u.active ? 'Deactivate' : 'Activate'}>
                {u.active ? <UserX /> : <UserCheck />}
              </Button>
            )}
          </div>
        ))}
      </Card>
      {adding && <AddUser onClose={() => setAdding(false)} />}
      {resetFor && (
        <Dialog open onOpenChange={(o) => !o && setResetFor(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Reset password · {resetFor.name}</DialogTitle>
            </DialogHeader>
            <form
              className="flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                const pw = (e.currentTarget.elements.namedItem('pw') as HTMLInputElement).value;
                patch.mutate({ id: resetFor.id, body: { password: pw } }, { onSuccess: () => setResetFor(null) });
              }}
            >
              <Input name="pw" type="password" minLength={8} required placeholder="New password (8+ characters)" autoComplete="new-password" />
              <Button type="submit">{t('common.save')}</Button>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function AddUser({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [f, setF] = useState({ name: '', email: '', role: 'agent', password: '', phone: '' });
  const create = useMutation({
    mutationFn: () => api('/team', { body: f }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['team'] });
      qc.invalidateQueries({ queryKey: ['me'] });
      toast.success('User created');
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Failed'),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('common.add')} user</DialogTitle>
        </DialogHeader>
        <form className="grid grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
          <div className="col-span-2 flex flex-col gap-1.5">
            <Label htmlFor="u-name">Name</Label>
            <Input id="u-name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </div>
          <div className="col-span-2 flex flex-col gap-1.5">
            <Label htmlFor="u-email">Email</Label>
            <Input id="u-email" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="u-role">Role</Label>
            <Select id="u-role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
              <option value="agent">agent</option>
              <option value="admin">admin</option>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="u-pw">Password</Label>
            <Input id="u-pw" type="password" minLength={8} required autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
          </div>
          <div className="col-span-2 flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={create.isPending}>{t('common.save')}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
