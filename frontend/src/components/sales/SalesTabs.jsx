import { Building2, CalendarClock, FileUp, Users } from 'lucide-react';
import { useAuth } from '../../lib/auth';
import { SubTabs } from '../ui';

export default function SalesTabs() {
  const { can } = useAuth();
  const leads = can('leads.view_own', 'leads.view_all');
  return (
    <SubTabs items={[
      { to: '/leads', label: 'Leads', icon: Users, show: leads },
      { to: '/leads/follow-ups', label: 'Follow-ups', icon: CalendarClock, show: leads },
      { to: '/clients', label: 'Clients', icon: Building2, end: false },
      { to: '/leads/import', label: 'Import', icon: FileUp, show: can('leads.import') },
    ]} />
  );
}
