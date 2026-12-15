import { AppShell, PageTransition, type NavGroup, type NavItem } from '@ra/ui'
import { ShellChromeProvider } from '@ra/ui/shellChrome'
import { useMlaAuth } from '../auth/MlaAuthProvider'
import { BookOpen, Building2, ClipboardList, FileCheck, FileQuestion, LifeBuoy, FileStack, Filter, Gauge, GitBranch, Home, HelpCircle, History, Map, Radar, Scale, ScrollText, Shield, Users } from 'lucide-react'

const topItems: NavItem[] = [{ to: '/', label: 'Overview', icon: Home as NavItem['icon'], end: true }]

const groups: NavGroup[] = [
  {
    id: 'clients',
    label: 'Clients',
    defaultOpen: true,
    items: [
      { to: '/organisations', label: 'Organisations', icon: Building2 as NavItem['icon'] },
      { to: '/requests', label: 'Requests', icon: LifeBuoy as NavItem['icon'] },
      { to: '/evidence', label: 'Evidence review', icon: FileCheck as NavItem['icon'] },
      { to: '/admin-audit', label: 'Admin audit', icon: Shield as NavItem['icon'] },
      { to: '/staff', label: 'Team & roles', icon: Users as NavItem['icon'] },
    ],
  },
  {
    id: 'methodology',
    label: 'Methodology',
    defaultOpen: true,
    items: [
      { to: '/requirements', label: 'Requirements', icon: BookOpen as NavItem['icon'] },
      { to: '/source-changes', label: 'Source changes', icon: Radar as NavItem['icon'] },
      { to: '/coverage', label: 'Coverage map', icon: Map as NavItem['icon'] },
      { to: '/applicability', label: 'Applicability', icon: Filter as NavItem['icon'] },
      { to: '/controls', label: 'Controls', icon: ClipboardList as NavItem['icon'] },
      { to: '/frameworks', label: 'Frameworks', icon: FileStack as NavItem['icon'] },
      { to: '/mappings', label: 'Mappings', icon: GitBranch as NavItem['icon'] },
      { to: '/policies', label: 'Policy templates', icon: ScrollText as NavItem['icon'] },
      { to: '/methodology-versions', label: 'Versions', icon: History as NavItem['icon'] },
    ],
  },
  {
    id: 'engines',
    label: 'Engines',
    defaultOpen: true,
    items: [
      { to: '/diagnostic-scoring', label: 'Diagnostic scoring', icon: Gauge as NavItem['icon'] },
      { to: '/diagnostic-regs', label: 'Diagnostic regs', icon: Scale as NavItem['icon'] },
      { to: '/diagnostic-questions', label: 'Diagnostic questions', icon: FileQuestion as NavItem['icon'] },
      { to: '/assessment-questions', label: 'Asset assessment questions', icon: HelpCircle as NavItem['icon'] },
    ],
  },
]

export function AdminLayout() {
  const { profile, signOut } = useMlaAuth()
  const label = profile?.full_name || profile?.email || 'MLA admin'

  return (
    <ShellChromeProvider>
      <AppShell
        title="Control Centre"
        userLabel={label}
        topItems={topItems}
        groups={groups}
        onSignOut={() => void signOut()}
      >
        <PageTransition />
      </AppShell>
    </ShellChromeProvider>
  )
}
