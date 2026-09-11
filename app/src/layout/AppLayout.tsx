import { AppShell, type NavGroup, type NavItem } from '../ui/AppShell'
import { ShellChromeProvider } from '../ui/shellChrome'
import { PageTransition } from '../ui/PageTransition'
import { CommandPalette, useCommandPalette } from '../ui/CommandPalette'
import { useAuth } from '../auth/AuthProvider'
import {
  Activity,
  Bell,
  Boxes,
  Building2,
  ClipboardList,
  CreditCard,
  FileText,
  LayoutGrid,
  ListChecks,
  Plug,
  ScrollText,
  Settings,
  Shield,
  Users,
} from 'lucide-react'

const topItems: NavItem[] = [
  { to: '/registry', label: 'Registry', icon: Boxes },
  { to: '/setup', label: 'Getting started', icon: ListChecks },
  { to: '/integrations', label: 'Connect', icon: Plug },
  { to: '/reports', label: 'Reports', icon: FileText },
]

const groups: NavGroup[] = [
  {
    id: 'governance',
    label: 'Governance',
    defaultOpen: true,
    items: [
      { to: '/controls', label: 'Controls', icon: ClipboardList },
      { to: '/policies', label: 'Rules', icon: ScrollText },
      { to: '/frameworks', label: 'Frameworks', icon: Shield },
      { to: '/organisation', label: 'Organisation', icon: Building2 },
    ],
  },
  {
    id: 'admin',
    label: 'Administration',
    defaultOpen: false,
    items: [
      { to: '/users', label: 'Users', icon: Users },
      { to: '/billing', label: 'Billing', icon: CreditCard },
      { to: '/plans', label: 'Subscription', icon: CreditCard },
      { to: '/alerts', label: 'Notifications', icon: Bell },
      { to: '/monitoring', label: 'Audit trail', icon: Activity },
      { to: '/settings', label: 'Settings', icon: Settings },
    ],
  },
  {
    id: 'workspace',
    label: 'Workspace',
    defaultOpen: false,
    items: [
      { to: '/home', label: 'Home (React)', icon: LayoutGrid },
    ],
  },
]

export function AppLayout() {
  const { user, signOut } = useAuth()
  const label = user?.email ?? 'Signed in'
  const { open, setOpen, openPalette } = useCommandPalette()

  return (
    <ShellChromeProvider>
      <AppShell
        title="RegAnchor"
        userLabel={label}
        topItems={topItems}
        groups={groups}
        onSignOut={async () => {
          await signOut()
          window.location.href = '/login'
        }}
        onOpenCommand={openPalette}
      >
        <PageTransition />
      </AppShell>
      <CommandPalette open={open} onOpenChange={setOpen} />
    </ShellChromeProvider>
  )
}
