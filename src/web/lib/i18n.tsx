import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

export type Locale = 'en' | 'fr' | 'ar';

const en = {
  'nav.board': 'Board', 'nav.list': 'List', 'nav.today': 'Today', 'nav.orders': 'Orders', 'nav.chats': 'Chats', 'nav.stats': 'Stats',
  'nav.dashboard': 'Dashboard', 'nav.finance': 'Finance', 'nav.campaigns': 'Campaigns', 'nav.activity': 'Activity', 'nav.resellers': 'Resellers & installers', 'nav.team': 'Team', 'nav.settings': 'Settings',
  'common.save': 'Save', 'common.cancel': 'Cancel', 'common.add': 'Add', 'common.edit': 'Edit', 'common.search': 'Search leads…',
  'common.loading': 'Loading…', 'common.retry': 'Retry', 'common.close': 'Close', 'common.confirm': 'Confirm', 'common.all': 'All',
  'common.export': 'Export CSV', 'common.filters': 'Filters', 'common.logout': 'Log out', 'common.theme': 'Dark mode',
  'common.language': 'Language', 'common.notifications': 'Notifications', 'common.markAllRead': 'Mark all read',
  'common.noNotifications': "You're all caught up", 'common.unassigned': 'Unassigned', 'common.done': 'Done', 'common.snooze': 'Snooze',
  'common.in1h': 'In 1 hour', 'common.tomorrow': 'Tomorrow', 'common.pickDate': 'Pick a date', 'common.error': 'Something went wrong',
  'common.saved': 'Saved', 'common.offline': 'Offline: showing cached data', 'common.never': 'Never', 'common.enablePush': 'Enable push notifications',
  'auth.title': 'Welcome back', 'auth.subtitle': 'Sign in to LeadFlow', 'auth.email': 'Email', 'auth.password': 'Password', 'auth.signIn': 'Sign in',
  'lead.new': 'New lead', 'lead.name': 'Full name', 'lead.phone': 'Phone', 'lead.email': 'Email', 'lead.city': 'City', 'lead.service': 'Service',
  'lead.source': 'Source', 'lead.campaign': 'Campaign', 'lead.ad': 'Ad', 'lead.assignee': 'Assignee', 'lead.stage': 'Stage',
  'lead.dealValue': 'Deal value', 'lead.attempts': 'Attempts', 'lead.lastCall': 'Last call', 'lead.nextFollowup': 'Next follow-up',
  'lead.lastOutcome': 'Last outcome', 'lead.lastNote': 'Last note', 'lead.situation': 'Situation', 'lead.call': 'Call',
  'lead.whatsapp': 'WhatsApp', 'lead.logCall': 'Log call', 'lead.returned': 'Returned', 'lead.created': 'Created',
  'lead.lostReason': 'Lost reason', 'lead.notCalled': 'Not called yet', 'lead.noFollowup': 'No follow-up planned', 'lead.attribution': 'Attribution',
  'lead.tracking': 'Tracking', 'lead.note': 'Note',
  'tabs.timeline': 'Timeline', 'tabs.chat': 'Chat', 'tabs.notes': 'Notes', 'tabs.deal': 'Deal & payments', 'tabs.info': 'Info',
  'source.whatsapp': 'WhatsApp', 'source.form': 'Form', 'source.manual': 'Manual', 'source.revendeur': 'Reseller',
  'call.title': 'Log a call', 'call.outcome': 'Outcome', 'call.note': 'One-line note (optional)', 'call.next': 'Next follow-up',
  'call.noFollowup': 'No follow-up', 'call.save': 'Save call', 'call.maxAttempts': 'Max attempts reached. Keep trying or mark as Lost?',
  'call.keepTrying': 'Keep trying', 'call.markLost': 'Mark Lost', 'call.confirmLost': 'Mark this lead as Lost?', 'call.createDeal': 'Create the deal',
  'today.overdue': 'Overdue', 'today.dueNow': 'Due now', 'today.later': 'Later today', 'today.uncalled': 'New leads not yet called',
  'today.awaiting': 'Messages awaiting reply', 'today.empty': 'Nothing to do right now 🎉', 'today.title': 'Today',
  'chat.placeholder': 'Type a message…', 'chat.send': 'Send', 'chat.voice': 'Record a voice message', 'chat.recording': 'Recording…', 'chat.cancelRec': 'Delete recording', 'chat.sendVoice': 'Send voice message', 'chat.micDenied': 'Microphone blocked: allow the microphone for this site in the browser.', 'chat.micUnsupported': 'This browser cannot record voice messages.', 'chat.tooShort': 'Voice message too short.', 'chat.voiceMax': 'Maximum length reached: voice message sent.', 'chat.windowClosed': 'The 24-hour window is closed',
  'chat.windowClosedHint': 'WhatsApp only allows approved templates when the customer has not written in the last 24 hours. Pick a template to restart the conversation.',
  'chat.windowOpen': '24h window open', 'chat.quickReplies': 'Quick replies', 'chat.template': 'Template', 'chat.empty': 'No messages yet', 'chat.inbox': 'Chats',
  'chat.notConfigured': 'WhatsApp is not configured: messages are stored but not sent.',
  'stats.leads': 'Leads', 'stats.clicks': 'WhatsApp clicks', 'stats.messages': 'Real messages', 'stats.ctm': 'Click → message',
  'stats.calls': 'Calls made', 'stats.contactRate': 'Contact rate', 'stats.won': 'Clients won', 'stats.conversion': 'Conversion',
  'stats.revenue': 'Revenue', 'stats.expenses': 'Expenses', 'stats.netProfit': 'Net profit', 'stats.outstanding': 'Outstanding',
  'stats.avgDeal': 'Avg deal', 'stats.cpl': 'Cost / lead', 'stats.cac': 'Cost / client', 'stats.roas': 'ROAS', 'stats.roi': 'ROI',
  'stats.booked': 'Booked', 'stats.vsPrev': 'vs previous period', 'stats.leadsPerDay': 'Leads per day', 'stats.revVsExp': 'Revenue vs expenses',
  'stats.funnel': 'Funnel', 'stats.lostReasons': 'Lost reasons', 'stats.bestCampaigns': 'Campaigns', 'stats.byHour': 'Leads by hour',
  'stats.leaderboard': 'Agent leaderboard', 'stats.byDay': 'Leads by weekday',
  'range.7d': 'Last 7 days', 'range.30d': 'Last 30 days', 'range.month': 'This month', 'range.lastMonth': 'Last month', 'range.90d': 'Last 90 days', 'range.year': 'This year', 'range.all': 'All time',
  'finance.deals': 'Deals', 'finance.payments': 'Payments', 'finance.expenses': 'Expenses', 'finance.addPayment': 'Add payment',
  'finance.addExpense': 'Add expense', 'finance.category': 'Category', 'finance.amount': 'Amount', 'finance.method': 'Method',
  'finance.date': 'Date', 'finance.paid': 'Paid', 'finance.balance': 'Balance', 'finance.newDeal': 'New deal',
  'settings.general': 'General', 'settings.stages': 'Stages', 'settings.outcomes': 'Outcomes', 'settings.reminders': 'Reminder rules',
  'settings.integrations': 'Integrations', 'settings.website': 'Website snippet', 'settings.backup': 'Backup',
};

type Key = keyof typeof en;
type Dict = Partial<Record<Key, string>>;

const fr: Dict = {
  'nav.board': 'Tableau', 'nav.list': 'Liste', 'nav.today': "Aujourd'hui", 'nav.orders': 'Commandes', 'nav.chats': 'Messages', 'nav.stats': 'Stats',
  'nav.dashboard': 'Tableau de bord', 'nav.finance': 'Finances', 'nav.campaigns': 'Campagnes', 'nav.activity': 'Activité', 'nav.resellers': 'Revendeurs & poseurs', 'nav.team': 'Équipe', 'nav.settings': 'Paramètres',
  'common.save': 'Enregistrer', 'common.cancel': 'Annuler', 'common.add': 'Ajouter', 'common.edit': 'Modifier', 'common.search': 'Rechercher…',
  'common.loading': 'Chargement…', 'common.retry': 'Réessayer', 'common.close': 'Fermer', 'common.confirm': 'Confirmer', 'common.all': 'Tous',
  'common.export': 'Exporter CSV', 'common.filters': 'Filtres', 'common.logout': 'Déconnexion', 'common.theme': 'Mode sombre',
  'common.language': 'Langue', 'common.notifications': 'Notifications', 'common.markAllRead': 'Tout marquer comme lu',
  'common.noNotifications': 'Rien de nouveau', 'common.unassigned': 'Non assigné', 'common.done': 'Fait', 'common.snooze': 'Reporter',
  'common.in1h': 'Dans 1 heure', 'common.tomorrow': 'Demain', 'common.pickDate': 'Choisir une date', 'common.error': 'Une erreur est survenue',
  'common.saved': 'Enregistré', 'common.never': 'Jamais', 'common.enablePush': 'Activer les notifications push',
  'auth.title': 'Bon retour', 'auth.subtitle': 'Connectez-vous à LeadFlow', 'auth.password': 'Mot de passe', 'auth.signIn': 'Se connecter',
  'lead.new': 'Nouveau lead', 'lead.name': 'Nom complet', 'lead.phone': 'Téléphone', 'lead.city': 'Ville', 'lead.service': 'Service',
  'lead.campaign': 'Campagne', 'lead.ad': 'Annonce', 'lead.assignee': 'Assigné à', 'lead.stage': 'Étape', 'lead.dealValue': 'Valeur',
  'lead.attempts': 'Tentatives', 'lead.lastCall': 'Dernier appel', 'lead.nextFollowup': 'Prochaine relance', 'lead.lastOutcome': 'Dernier résultat',
  'lead.lastNote': 'Dernière note', 'lead.situation': 'Situation', 'lead.call': 'Appeler', 'lead.logCall': 'Noter un appel',
  'lead.returned': 'Revenu', 'lead.created': 'Créé', 'lead.lostReason': 'Raison de perte', 'lead.notCalled': 'Pas encore appelé',
  'lead.noFollowup': 'Aucune relance prévue',
  'tabs.timeline': 'Historique', 'tabs.chat': 'Discussion', 'tabs.notes': 'Notes', 'tabs.deal': 'Vente & paiements', 'tabs.info': 'Infos',
  'source.form': 'Formulaire', 'source.manual': 'Manuel', 'source.revendeur': 'Revendeur',
  'call.title': 'Noter un appel', 'call.outcome': 'Résultat', 'call.note': 'Note rapide (facultatif)', 'call.next': 'Prochaine relance',
  'call.noFollowup': 'Pas de relance', 'call.save': "Enregistrer l'appel", 'call.maxAttempts': 'Nombre max de tentatives atteint. Continuer ou marquer Perdu ?',
  'call.keepTrying': 'Continuer', 'call.markLost': 'Marquer Perdu', 'call.confirmLost': 'Marquer ce lead comme Perdu ?', 'call.createDeal': 'Créer la vente',
  'today.overdue': 'En retard', 'today.dueNow': 'Maintenant', 'today.later': "Plus tard aujourd'hui", 'today.uncalled': 'Nouveaux leads non appelés',
  'today.awaiting': 'Messages sans réponse', 'today.empty': 'Rien à faire pour le moment 🎉', 'today.title': "Aujourd'hui",
  'chat.placeholder': 'Écrire un message…', 'chat.send': 'Envoyer', 'chat.voice': 'Enregistrer un message vocal', 'chat.recording': 'Enregistrement…', 'chat.cancelRec': 'Supprimer l\'enregistrement', 'chat.sendVoice': 'Envoyer le vocal', 'chat.micDenied': 'Micro bloqué : autorisez le micro pour ce site dans le navigateur.', 'chat.micUnsupported': 'Ce navigateur ne peut pas enregistrer de vocal.', 'chat.tooShort': 'Message vocal trop court.', 'chat.voiceMax': 'Durée maximale atteinte : vocal envoyé.', 'chat.windowClosed': 'La fenêtre de 24 h est fermée',
  'chat.windowClosedHint': "WhatsApp n'autorise que des modèles approuvés si le client n'a pas écrit depuis 24 h. Choisissez un modèle.",
  'chat.quickReplies': 'Réponses rapides', 'chat.template': 'Modèle', 'chat.empty': 'Aucun message',
  'stats.clicks': 'Clics WhatsApp', 'stats.messages': 'Vrais messages', 'stats.ctm': 'Clic → message', 'stats.calls': 'Appels',
  'stats.contactRate': 'Taux de contact', 'stats.won': 'Clients gagnés', 'stats.revenue': "Chiffre d'affaires", 'stats.expenses': 'Dépenses',
  'stats.netProfit': 'Bénéfice net', 'stats.outstanding': 'Reste à encaisser', 'stats.avgDeal': 'Panier moyen', 'stats.cpl': 'Coût / lead',
  'stats.cac': 'Coût / client', 'stats.booked': 'Ventes signées', 'stats.vsPrev': 'vs période précédente', 'stats.lostReasons': 'Raisons de perte',
  'finance.deals': 'Ventes', 'finance.payments': 'Paiements', 'finance.expenses': 'Dépenses', 'finance.addPayment': 'Ajouter un paiement',
  'finance.addExpense': 'Ajouter une dépense', 'finance.category': 'Catégorie', 'finance.amount': 'Montant', 'finance.method': 'Mode',
  'finance.paid': 'Payé', 'finance.balance': 'Solde', 'finance.newDeal': 'Nouvelle vente',
};

const ar: Dict = {
  'nav.board': 'اللوحة', 'nav.list': 'القائمة', 'nav.today': 'اليوم', 'nav.chats': 'المحادثات', 'nav.stats': 'الإحصائيات',
  'nav.dashboard': 'لوحة القيادة', 'nav.finance': 'المالية', 'nav.campaigns': 'الحملات', 'nav.activity': 'النشاط', 'nav.resellers': 'الموزعون', 'nav.team': 'الفريق', 'nav.settings': 'الإعدادات',
  'common.save': 'حفظ', 'common.cancel': 'إلغاء', 'common.add': 'إضافة', 'common.edit': 'تعديل', 'common.search': 'بحث…',
  'common.loading': 'جار التحميل…', 'common.close': 'إغلاق', 'common.confirm': 'تأكيد', 'common.all': 'الكل', 'common.logout': 'تسجيل الخروج',
  'common.theme': 'الوضع الداكن', 'common.language': 'اللغة', 'common.notifications': 'الإشعارات', 'common.done': 'تم', 'common.snooze': 'تأجيل',
  'common.tomorrow': 'غدا', 'common.unassigned': 'غير مسند',
  'auth.title': 'مرحبا بعودتك', 'auth.subtitle': 'سجّل الدخول إلى LeadFlow', 'auth.email': 'البريد الإلكتروني', 'auth.password': 'كلمة المرور', 'auth.signIn': 'دخول',
  'lead.new': 'عميل جديد', 'lead.name': 'الاسم الكامل', 'lead.phone': 'الهاتف', 'lead.city': 'المدينة', 'lead.stage': 'المرحلة',
  'lead.assignee': 'المسؤول', 'lead.attempts': 'المحاولات', 'lead.lastCall': 'آخر مكالمة', 'lead.nextFollowup': 'المتابعة القادمة',
  'lead.situation': 'الوضعية', 'lead.call': 'اتصال', 'lead.logCall': 'تسجيل مكالمة', 'lead.notCalled': 'لم يتم الاتصال بعد',
  'tabs.timeline': 'السجل', 'tabs.chat': 'المحادثة', 'tabs.notes': 'ملاحظات', 'tabs.deal': 'الصفقة والدفعات', 'tabs.info': 'معلومات',
  'call.title': 'تسجيل مكالمة', 'call.outcome': 'النتيجة', 'call.save': 'حفظ', 'call.next': 'المتابعة القادمة',
  'today.overdue': 'متأخر', 'today.dueNow': 'الآن', 'today.later': 'لاحقا اليوم', 'today.uncalled': 'عملاء جدد لم يتم الاتصال بهم',
  'today.awaiting': 'رسائل بانتظار الرد', 'today.title': 'اليوم',
  'chat.placeholder': 'اكتب رسالة…', 'chat.send': 'إرسال', 'chat.voice': 'تسجيل رسالة صوتية', 'chat.recording': 'جارٍ التسجيل…', 'chat.cancelRec': 'حذف التسجيل', 'chat.sendVoice': 'إرسال الرسالة الصوتية', 'chat.micDenied': 'الميكروفون محظور: اسمح بالميكروفون لهذا الموقع في المتصفح.', 'chat.micUnsupported': 'هذا المتصفح لا يستطيع تسجيل رسالة صوتية.', 'chat.tooShort': 'الرسالة الصوتية قصيرة جدًا.', 'chat.voiceMax': 'تم بلوغ المدة القصوى: أُرسلت الرسالة الصوتية.',
  'stats.leads': 'العملاء المحتملون', 'stats.revenue': 'رقم المعاملات', 'stats.expenses': 'المصاريف', 'stats.netProfit': 'الربح الصافي',
};

const DICTS: Record<Locale, Dict> = { en, fr, ar };

interface I18nCtx {
  locale: Locale;
  setLocale: (l: Locale) => void;
  t: (k: Key, vars?: Record<string, string | number>) => string;
  dir: 'ltr' | 'rtl';
}

const Ctx = createContext<I18nCtx | null>(null);

function initialLocale(): Locale {
  try {
    const s = localStorage.getItem('lf-locale');
    if (s === 'en' || s === 'fr' || s === 'ar') return s;
  } catch {
    /* storage unavailable */
  }
  const nav = navigator.language.slice(0, 2);
  return nav === 'fr' || nav === 'ar' ? nav : 'en';
}

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);
  const dir = locale === 'ar' ? 'rtl' : 'ltr';
  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = dir;
  }, [locale, dir]);
  const setLocale = useCallback((l: Locale) => {
    setLocaleState(l);
    try {
      localStorage.setItem('lf-locale', l);
    } catch {
      /* ignore */
    }
  }, []);
  const t = useCallback(
    (k: Key, vars?: Record<string, string | number>) => {
      let s = DICTS[locale][k] ?? en[k] ?? k;
      if (vars) for (const [n, v] of Object.entries(vars)) s = s.replace(`{${n}}`, String(v));
      return s;
    },
    [locale],
  );
  const value = useMemo(() => ({ locale, setLocale, t, dir }) as I18nCtx, [locale, setLocale, t, dir]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18nCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('I18nProvider missing');
  return c;
}

export type TKey = Key;
