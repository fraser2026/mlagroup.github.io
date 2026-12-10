import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { NuqsAdapter } from 'nuqs/adapters/react-router/v7'
import { AuthProvider } from './auth/AuthProvider'
import { RequireAuth } from './auth/RequireAuth'
import { LoginPage } from './auth/LoginPage'
import { AcceptInvitePage } from './auth/AcceptInvitePage'
import { ResetPasswordPage } from './auth/ResetPasswordPage'
import { AppLayout } from './layout/AppLayout'
import { MyWorkPage } from './pages/MyWorkPage'
import { IntegrationsPage } from './pages/IntegrationsPage'
import { RegistryPage } from './pages/RegistryPage'
import { RegistryDetailPage } from './pages/RegistryDetailPage'
import { ControlsPage } from './pages/ControlsPage'
import { ControlsDetailPage } from './pages/ControlsDetailPage'
import { EvidencePage } from './pages/EvidencePage'
import { PoliciesPage } from './pages/PoliciesPage'
import { PoliciesDetailPage } from './pages/PoliciesDetailPage'
import { PoliciesDraftPage } from './pages/PoliciesDraftPage'
import { FrameworksPage } from './pages/FrameworksPage'
import { FrameworkDetailPage } from './pages/FrameworkDetailPage'
import { BuiltinFrameworkPage } from './pages/BuiltinFrameworkPage'
import { MonitoringPage } from './pages/MonitoringPage'
import { GatewayPage } from './pages/GatewayPage'
import { OrganisationPage } from './pages/OrganisationPage'
import { SettingsPage } from './pages/SettingsPage'
import { OAuthConsentPage } from './pages/OAuthConsentPage'
import { PortalBridgePage } from './pages/PortalBridgePage'
import { LegacyPortalRedirect } from './pages/LegacyPortalRedirect'
import { UsersPage } from './pages/UsersPage'
import { BillingPage } from './pages/BillingPage'
import { PlansPage } from './pages/PlansPage'
import { AlertsPage } from './pages/AlertsPage'
import { ReportsPage } from './pages/ReportsPage'
import { ApiKeysPage } from './pages/ApiKeysPage'
import { DataBackendsPage } from './pages/DataBackendsPage'
import { AuthenticationPage } from './pages/AuthenticationPage'
import { AuditorAccessPage } from './pages/AuditorAccessPage'
import { AuditorPortalPage } from './pages/AuditorPortalPage'

/**
 * React app is the primary shell. Legacy /portal/* routes map into React.
 * Static assessment/report HTML remains under /legacy/*.
 */
export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <NuqsAdapter>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="/invite" element={<AcceptInvitePage />} />
            <Route path="/auditor/:token" element={<AuditorPortalPage />} />
            <Route
              path="/oauth/consent"
              element={
                <RequireAuth>
                  <OAuthConsentPage />
                </RequireAuth>
              }
            />
            {/* Optional full-document portal bridge */}
            <Route
              path="/portal"
              element={
                <RequireAuth>
                  <PortalBridgePage hash="dashboard" />
                </RequireAuth>
              }
            />
            <Route
              path="/portal/:view"
              element={
                <RequireAuth>
                  <PortalBridgePage />
                </RequireAuth>
              }
            />
            <Route
              path="/portal/:view/:id"
              element={
                <RequireAuth>
                  <PortalBridgePage />
                </RequireAuth>
              }
            />
            <Route
              path="/"
              element={
                <RequireAuth>
                  <AppLayout />
                </RequireAuth>
              }
            >
              <Route index element={<Navigate to="/registry" replace />} />
              <Route path="setup" element={<Navigate to="/registry" replace />} />
              <Route path="registry" element={<RegistryPage />} />
              <Route path="registry/:id" element={<RegistryDetailPage />} />
              <Route path="frameworks" element={<FrameworksPage />} />
              <Route path="frameworks/builtin/:slug" element={<BuiltinFrameworkPage />} />
              <Route path="frameworks/:id" element={<FrameworkDetailPage />} />
              <Route path="controls" element={<ControlsPage />} />
              <Route path="controls/:id" element={<ControlsDetailPage />} />
              <Route path="evidence" element={<EvidencePage />} />
              <Route path="policies" element={<PoliciesPage />} />
              {/* Single route so first-save navigate does not remount and wipe the chat thread. */}
              <Route path="policies/draft/:policyId?" element={<PoliciesDraftPage />} />
              <Route path="policies/:id" element={<PoliciesDetailPage />} />
              <Route path="integrations" element={<IntegrationsPage />} />
              <Route path="monitoring" element={<MonitoringPage />} />
              <Route path="gateway" element={<GatewayPage />} />
              <Route path="organisation" element={<OrganisationPage />} />
              <Route path="settings" element={<SettingsPage />} />
              <Route path="users" element={<UsersPage />} />
              <Route path="billing" element={<BillingPage />} />
              <Route path="plans" element={<PlansPage />} />
              <Route path="alerts" element={<AlertsPage />} />
              <Route path="reports" element={<ReportsPage />} />
              <Route path="api-keys" element={<ApiKeysPage />} />
              <Route path="data-backends" element={<DataBackendsPage />} />
              <Route path="authentication" element={<AuthenticationPage />} />
              <Route path="auditor-access" element={<AuditorAccessPage />} />
              <Route path="my-work" element={<MyWorkPage />} />
              <Route path="home" element={<Navigate to="/my-work" replace />} />
              <Route path="legacy-portal" element={<LegacyPortalRedirect hash="dashboard" />} />
            </Route>
            <Route path="*" element={<Navigate to="/registry" replace />} />
          </Routes>
        </NuqsAdapter>
      </BrowserRouter>
    </AuthProvider>
  )
}
